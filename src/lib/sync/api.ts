import { SUPABASE_KEY, SUPABASE_URL } from './config'

/** Một mục trên server: `key` đã băm (HMAC), `data` / `iv` đã mã hóa (base64url). */
export interface WireItem {
  key: string
  data: string
  iv: string
  deleted: boolean
}
export interface PulledItem extends WireItem {
  rev: number
}

export type SyncErrorCode = 'bad_auth' | 'rate_limited' | 'exists' | 'too_many' | 'too_large' | 'quota' | 'network' | 'server'

export class SyncError extends Error {
  code: SyncErrorCode
  constructor(code: SyncErrorCode, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

/** RPC của supabase/migrations/001_sync.sql. Lỗi nghiệp vụ → SyncError(code). */
export interface SyncApi {
  create(id: string, auth: string, codeVersion: number): Promise<void>
  head(id: string, auth: string): Promise<{ rev: number; codeVersion: number }>
  pull(id: string, auth: string, sinceRev: number, limit: number): Promise<{ rev: number; items: PulledItem[]; more: boolean }>
  push(id: string, auth: string, items: WireItem[]): Promise<{ rev: number; prev: number }>
  deleteGroup(id: string, auth: string): Promise<void>
}

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>

/** Bọc một hàm gọi RPC (trả jsonb) thành SyncApi. Dùng chung cho Supabase thật và mock. */
export function apiFromRpc(rpc: Rpc): SyncApi {
  const call = async (fn: string, args: Record<string, unknown>) => {
    const r = await rpc(fn, args)
    if (r && typeof r.error === 'string') throw new SyncError(r.error as SyncErrorCode)
    return r
  }
  return {
    async create(id, auth, codeVersion) {
      await call('sync_create', { p_id: id, p_auth: auth, p_code_version: codeVersion })
    },
    async head(id, auth) {
      const r = await call('sync_head', { p_id: id, p_auth: auth })
      return { rev: Number(r.rev), codeVersion: Number(r.code_version) }
    },
    async pull(id, auth, sinceRev, limit) {
      const r = await call('sync_pull', { p_id: id, p_auth: auth, p_since_rev: sinceRev, p_limit: limit })
      const items = ((r.items as PulledItem[] | null) ?? []).map((x) => ({ ...x, rev: Number(x.rev) }))
      return { rev: Number(r.rev), items, more: Boolean(r.more) }
    },
    async push(id, auth, items) {
      const r = await call('sync_push', { p_id: id, p_auth: auth, p_items: items })
      return { rev: Number(r.rev), prev: Number(r.prev) }
    },
    async deleteGroup(id, auth) {
      await call('sync_delete_group', { p_id: id, p_auth: auth })
    },
  }
}

let real: Promise<SyncApi> | null = null

/** Supabase thật: @supabase/supabase-js chỉ tải (dynamic import) ở lần gọi đầu tiên. */
export function supabaseApi(): Promise<SyncApi> {
  real ??= import('./supabase').then(({ createClient }) => {
    const client = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    return apiFromRpc(async (fn, args) => {
      let res
      try {
        res = await client.rpc(fn, args)
      } catch (e) {
        throw new SyncError('network', String(e))
      }
      if (res.error) {
        // fetch lỗi (mất mạng) → status 0 / message "Failed to fetch"
        const net = !res.status || /fetch|network/i.test(res.error.message)
        throw new SyncError(net ? 'network' : 'server', res.error.message)
      }
      return (res.data ?? {}) as Record<string, unknown>
    })
  })
  return real
}

/**
 * Gửi nốt khi ẩn app / rời trang: fetch keepalive thẳng tới REST RPC (trình duyệt vẫn gửi khi trang đóng).
 * Thân request keepalive bị giới hạn ~64 KB nên chỉ gửi lô nhỏ; phần còn lại nằm trong outbox cho lần sau.
 */
export function pushKeepalive(id: string, auth: string, items: WireItem[]): void {
  try {
    void fetch(`${SUPABASE_URL}/rest/v1/rpc/sync_push`, {
      method: 'POST',
      keepalive: true,
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_id: id, p_auth: auth, p_items: items }),
    }).catch(() => {})
  } catch {
    // trình duyệt không hỗ trợ keepalive: để lần sau
  }
}
