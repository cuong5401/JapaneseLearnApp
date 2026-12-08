-- Kotonoha: đồng bộ dữ liệu học giữa các thiết bị bằng mã đồng bộ.
-- Chạy trong Supabase Dashboard → SQL Editor (chạy lại nhiều lần không lỗi).
--
-- Mô hình bảo mật:
--  * Không có tài khoản. Client suy ra từ mã đồng bộ: group id (khóa dòng), auth token (server chỉ lưu SHA-256),
--    khóa AES-GCM mã hóa nội dung từng mục TRƯỚC khi gửi. Server chỉ thấy tên mục đã băm + dữ liệu đã mã hóa.
--  * Bảng bật RLS, KHÔNG có policy, thu hồi mọi quyền của anon / authenticated → không đọc / ghi bảng trực tiếp được.
--  * Truy cập duy nhất qua các hàm SECURITY DEFINER bên dưới (GRANT EXECUTE cho anon), hàm nào cũng kiểm tra auth.
--  * Thử sai quá 20 lần / 10 phút theo IP → từ chối tạm thời ('rate_limited').
--  * Lỗi nghiệp vụ trả về {"error": "..."} (không RAISE, để bản ghi thử sai không bị rollback).

create extension if not exists pgcrypto with schema extensions;

-- ───────────── Bảng ─────────────

create table if not exists public.sync_groups (
  id           text primary key,
  auth_hash    text not null,
  rev          bigint not null default 0,
  code_version smallint not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.sync_items (
  group_id   text not null references public.sync_groups (id) on delete cascade,
  key        text not null,
  data       text,
  iv         text,
  deleted    boolean not null default false,
  rev        bigint not null,
  updated_at timestamptz not null default now(),
  primary key (group_id, key)
);
create index if not exists sync_items_group_rev_idx on public.sync_items (group_id, rev);

create table if not exists public.sync_failures (
  ip text not null,
  at timestamptz not null default now()
);
create index if not exists sync_failures_ip_at_idx on public.sync_failures (ip, at);
create index if not exists sync_failures_at_idx on public.sync_failures (at);

alter table public.sync_groups   enable row level security;
alter table public.sync_items    enable row level security;
alter table public.sync_failures enable row level security;

revoke all on table public.sync_groups, public.sync_items, public.sync_failures from public, anon, authenticated;

-- ───────────── Hàm nội bộ (không cấp cho anon) ─────────────

-- IP của request (PostgREST đặt request.headers). Không có → 'unknown'.
create or replace function public._sync_ip()
returns text
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  h json;
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    h := null;
  end;
  return coalesce(
    nullif(trim(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1)), ''),
    nullif(h ->> 'cf-connecting-ip', ''),
    nullif(h ->> 'x-real-ip', ''),
    'unknown'
  );
end;
$$;

-- Kiểm tra auth của nhóm. Trả null nếu đúng, 'rate_limited' / 'bad_auth' nếu không (và ghi lần thử sai).
create or replace function public._sync_auth(p_id text, p_auth text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ip   text := public._sync_ip();
  v_hash text;
begin
  if (select count(*) from public.sync_failures where ip = v_ip and at > now() - interval '10 minutes') >= 20 then
    return 'rate_limited';
  end if;
  select auth_hash into v_hash from public.sync_groups where id = p_id;
  if v_hash is null or v_hash <> encode(extensions.digest(coalesce(p_auth, ''), 'sha256'), 'hex') then
    -- tự dọn bản ghi cũ
    delete from public.sync_failures where at < now() - interval '1 day';
    insert into public.sync_failures (ip) values (v_ip);
    return 'bad_auth';
  end if;
  return null;
end;
$$;

-- ───────────── RPC ─────────────

-- Tạo nhóm. Trùng id → {"error":"exists"} để client tạo mã khác.
create or replace function public.sync_create(p_id text, p_auth text, p_code_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_id is null or p_id !~ '^[0-9a-f]{32}$' or p_auth is null or char_length(p_auth) < 32 or char_length(p_auth) > 128
     or p_code_version is null or p_code_version < 1 or p_code_version > 100 then
    return jsonb_build_object('error', 'bad_request');
  end if;
  insert into public.sync_groups (id, auth_hash, code_version)
  values (p_id, encode(extensions.digest(p_auth, 'sha256'), 'hex'), p_code_version)
  on conflict (id) do nothing;
  if not found then
    return jsonb_build_object('error', 'exists');
  end if;
  return jsonb_build_object('ok', true, 'rev', 0);
end;
$$;

-- rev hiện tại của nhóm (lệnh nhẹ để kiểm tra có gì mới).
create or replace function public.sync_head(p_id text, p_auth text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_err text := public._sync_auth(p_id, p_auth);
  v_rev bigint;
  v_ver smallint;
begin
  if v_err is not null then
    return jsonb_build_object('error', v_err);
  end if;
  select rev, code_version into v_rev, v_ver from public.sync_groups where id = p_id;
  return jsonb_build_object('rev', v_rev, 'code_version', v_ver);
end;
$$;

-- Các mục có rev > p_since_rev, sắp theo rev, tối đa p_limit (≤ 1000) mục mỗi trang; "more" = còn trang sau.
create or replace function public.sync_pull(p_id text, p_auth text, p_since_rev bigint, p_limit integer default 500)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_err   text := public._sync_auth(p_id, p_auth);
  v_lim   integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
  v_rev   bigint;
  v_items jsonb;
  v_last  bigint;
begin
  if v_err is not null then
    return jsonb_build_object('error', v_err);
  end if;
  select rev into v_rev from public.sync_groups where id = p_id;
  select coalesce(jsonb_agg(jsonb_build_object('key', t.key, 'data', t.data, 'iv', t.iv, 'deleted', t.deleted, 'rev', t.rev) order by t.rev), '[]'::jsonb),
         max(t.rev)
    into v_items, v_last
    from (
      select i.key, i.data, i.iv, i.deleted, i.rev
        from public.sync_items i
       where i.group_id = p_id and i.rev > coalesce(p_since_rev, 0)
       order by i.rev
       limit v_lim
    ) t;
  return jsonb_build_object(
    'rev', v_rev,
    'items', v_items,
    'more', v_last is not null and exists (select 1 from public.sync_items where group_id = p_id and rev > v_last)
  );
end;
$$;

-- Ghi / cập nhật các mục trong một transaction; mỗi mục nhận rev tăng dần (rev nhóm + 1). Trả {rev, prev}.
-- Giới hạn: ≤ 500 mục / lần, mỗi mục ≤ 64 KB, tổng mỗi nhóm ≤ 10 MB.
create or replace function public.sync_push(p_id text, p_auth text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_err   text := public._sync_auth(p_id, p_auth);
  v_prev  bigint;
  v_rev   bigint;
  v_total bigint;
  v_item  jsonb;
begin
  if v_err is not null then
    return jsonb_build_object('error', v_err);
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('error', 'bad_request');
  end if;
  if jsonb_array_length(p_items) > 500 then
    return jsonb_build_object('error', 'too_many');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) x
     where coalesce(x ->> 'key', '') = '' or char_length(x ->> 'key') > 64
        or coalesce(octet_length(x ->> 'data'), 0) > 65536 or coalesce(octet_length(x ->> 'iv'), 0) > 64
  ) then
    return jsonb_build_object('error', 'too_large');
  end if;

  -- khóa dòng nhóm: các lần push cùng nhóm chạy lần lượt, rev không trùng
  select rev into v_prev from public.sync_groups where id = p_id for update;

  select coalesce(sum(octet_length(i.data)), 0) into v_total
    from public.sync_items i
   where i.group_id = p_id
     and i.key not in (select x ->> 'key' from jsonb_array_elements(p_items) x);
  v_total := v_total + (select coalesce(sum(octet_length(x ->> 'data')), 0) from jsonb_array_elements(p_items) x);
  if v_total > 10485760 then
    return jsonb_build_object('error', 'quota');
  end if;

  v_rev := v_prev;
  for v_item in select e.value from jsonb_array_elements(p_items) with ordinality as e(value, ord) order by e.ord loop
    v_rev := v_rev + 1;
    insert into public.sync_items (group_id, key, data, iv, deleted, rev, updated_at)
    values (p_id, v_item ->> 'key', v_item ->> 'data', v_item ->> 'iv', coalesce((v_item ->> 'deleted')::boolean, false), v_rev, now())
    on conflict (group_id, key) do update
      set data = excluded.data, iv = excluded.iv, deleted = excluded.deleted, rev = excluded.rev, updated_at = now();
  end loop;

  update public.sync_groups set rev = v_rev, updated_at = now() where id = p_id;
  return jsonb_build_object('rev', v_rev, 'prev', v_prev);
end;
$$;

-- Xóa toàn bộ dữ liệu của nhóm (mục bị xóa theo nhờ on delete cascade).
create or replace function public.sync_delete_group(p_id text, p_auth text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_err text := public._sync_auth(p_id, p_auth);
begin
  if v_err is not null then
    return jsonb_build_object('error', v_err);
  end if;
  delete from public.sync_groups where id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- ───────────── Quyền ─────────────

revoke all on function public._sync_ip() from public, anon, authenticated;
revoke all on function public._sync_auth(text, text) from public, anon, authenticated;

revoke all on function public.sync_create(text, text, integer) from public, anon, authenticated;
revoke all on function public.sync_head(text, text) from public, anon, authenticated;
revoke all on function public.sync_pull(text, text, bigint, integer) from public, anon, authenticated;
revoke all on function public.sync_push(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.sync_delete_group(text, text) from public, anon, authenticated;

grant usage on schema public to anon;
grant execute on function public.sync_create(text, text, integer) to anon;
grant execute on function public.sync_head(text, text) to anon;
grant execute on function public.sync_pull(text, text, bigint, integer) to anon;
grant execute on function public.sync_push(text, text, jsonb) to anon;
grant execute on function public.sync_delete_group(text, text) to anon;

-- PostgREST nạp lại danh sách hàm
notify pgrst, 'reload schema';
