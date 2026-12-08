import { supabaseApi, pushKeepalive, SyncError, type SyncApi, type WireItem } from './api'
import { generateCode } from './code'
import {
  codeVersionOf,
  currentCodeVersion,
  MAX_ITEM_BYTES,
  MAX_ITEMS_PER_PUSH,
  PULL_INTERVAL_MS,
  PULL_PAGE,
  PUSH_DELAY_MS,
  PUSH_MIN_INTERVAL_MS,
  SYNC_CODE_LENGTH,
} from './config'
import { decryptItem, deriveStoredKeys, encryptItem, importKeys, serverKey, type StoredKeys, type SyncKeys } from './crypto'
import {
  applyChanges,
  collectAll,
  collectDomain,
  decide,
  domainOf,
  DOMAINS,
  hashValue,
  sanitizeValue,
  type Change,
  type Domain,
  type Incoming,
  type LearningSnapshot,
} from './items'
import { syncStorage, type Meta, type Outbox, type SyncStorage } from './state'
import { syncStatus } from './status'
import { liveStores, type StoreBridge } from './stores'

/**
 * Engine đồng bộ (chỉ nạp khi máy đã bật đồng bộ hoặc người dùng mở thao tác bật / nhập mã):
 *  - theo dõi store → mục đổi (so `meta` = băm từng mục) vào outbox, có updatedAt;
 *  - đẩy outbox theo lô (chờ ~10 giây, tối đa 1 lần / 30 giây), mã hóa từng mục;
 *  - kéo về khi mở app / quay lại app / có mạng / mỗi 5 phút: sync_head rồi sync_pull(since = lastRev) nếu có rev mới.
 */

/** Nội dung mã hóa của một mục: key gốc, updatedAt, giá trị (không có nếu là tombstone). */
interface Payload {
  k: string
  u: number
  v?: unknown
  d?: 1
}

export interface EngineDeps {
  api: () => Promise<SyncApi>
  storage: SyncStorage
  stores: StoreBridge
  now?: () => number
  /** PBKDF2 vòng (test giảm cho nhanh) */
  iterations?: number
  /** false trong test: không hẹn giờ, không gắn sự kiện trình duyệt */
  auto?: boolean
}

export type JoinError = 'bad_code' | 'wrong_code' | 'rate_limited' | 'network' | 'server'

export function createSyncEngine(deps: EngineDeps) {
  const { storage, stores } = deps
  const now = deps.now ?? Date.now
  const auto = deps.auto ?? true
  let keys: SyncKeys | null = null
  let running = false
  let applying = false
  let lastPushAt = 0
  let pushTimer: ReturnType<typeof setTimeout> | null = null
  let trackTimer: ReturnType<typeof setTimeout> | null = null
  const dirty = new Set<Domain>()
  const cleanups: (() => void)[] = []
  /** Một thao tác mạng tại một thời điểm. */
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn, fn)
    chain = p.catch(() => {})
    return p
  }

  /* ───────── Theo dõi thay đổi ───────── */

  /** So snapshot với meta: mục mới / đổi → outbox; mục biến mất → tombstone (trừ log). */
  function diff(domains: Iterable<Domain>, snap: LearningSnapshot = stores.read()): number {
    const meta = storage.meta()
    const outbox = storage.outbox()
    const t = now()
    let n = 0
    for (const d of domains) {
      const cur = collectDomain(d, snap)
      for (const [k, v] of cur) {
        const h = hashValue(v)
        if (meta[k]?.[0] !== h) {
          meta[k] = [h, t]
          outbox[k] = t
          n++
        }
      }
      for (const k of Object.keys(meta)) {
        if (domainOf(k) !== d || cur.has(k) || meta[k][0] === '-') continue
        if (d === 'log') {
          // Lịch sử cũ bị cắt (MAX_LOGS) không xóa ở máy khác.
          delete meta[k]
          continue
        }
        meta[k] = ['-', t]
        outbox[k] = t
        n++
      }
    }
    storage.setMeta(meta)
    storage.setOutbox(outbox)
    if (n) schedulePush()
    return n
  }

  function onStoreChange(d: Domain) {
    if (applying || !running) return
    dirty.add(d)
    if (!auto) return
    trackTimer ??= setTimeout(() => {
      trackTimer = null
      const list = [...dirty]
      dirty.clear()
      diff(list)
    }, 300)
  }

  /* ───────── Đẩy lên ───────── */

  function schedulePush() {
    if (!auto || !running || pushTimer) return
    const wait = Math.max(PUSH_DELAY_MS, lastPushAt + PUSH_MIN_INTERVAL_MS - now())
    pushTimer = setTimeout(() => {
      pushTimer = null
      void push().catch(() => {})
    }, wait)
  }

  async function wireItems(keyList: string[], meta: Meta, outbox: Outbox, maxBytes: number): Promise<{ wire: WireItem[]; sent: Outbox }> {
    const k = keys!
    const domains = new Set(keyList.map(domainOf).filter((d): d is Domain => d !== null))
    const snap = stores.read()
    const values = new Map<string, unknown>()
    for (const d of domains) for (const [key, v] of collectDomain(d, snap)) values.set(key, v)
    const wire: WireItem[] = []
    const sent: Outbox = {}
    let bytes = 0
    for (const key of keyList) {
      const u = meta[key]?.[1] ?? outbox[key]
      const deleted = !values.has(key)
      const payload: Payload = deleted ? { k: key, u, d: 1 } : { k: key, u, v: values.get(key) }
      const sKey = await serverKey(k, key)
      const enc = await encryptItem(k, sKey, payload)
      if (enc.data.length > MAX_ITEM_BYTES) {
        console.warn('[sync] mục quá lớn, bỏ qua', key) // i18n-ignore
        sent[key] = outbox[key]
        continue
      }
      if (wire.length && bytes + enc.data.length > maxBytes) break
      bytes += enc.data.length
      wire.push({ key: sKey, data: enc.data, iv: enc.iv, deleted })
      sent[key] = outbox[key]
    }
    return { wire, sent }
  }

  /** Gửi các mục trong outbox (theo lô). Trả số mục đã gửi. */
  function push(onProgress?: (done: number, total: number) => void): Promise<number> {
    return serial(async () => {
      if (!keys) return 0
      let total = Object.keys(storage.outbox()).length
      let done = 0
      if (!total) return 0
      const api = await deps.api()
      for (;;) {
        const outbox = storage.outbox()
        const list = Object.keys(outbox).slice(0, MAX_ITEMS_PER_PUSH)
        if (!list.length) break
        const { wire, sent } = await wireItems(list, storage.meta(), outbox, 900_000)
        if (wire.length) {
          const r = await guard(() => api.push(keys!.groupId, keys!.authToken, wire))
          const st = storage.state()
          // Không ai ghi xen giữa → không cần tải lại mục của chính mình.
          storage.setState({ lastRev: r.prev === st.lastRev ? r.rev : st.lastRev, lastSyncAt: now() })
        }
        // Chỉ bỏ khỏi outbox mục không bị sửa thêm trong lúc gửi.
        const after = storage.outbox()
        for (const [key, u] of Object.entries(sent)) if (after[key] === u) delete after[key]
        storage.setOutbox(after)
        done += Object.keys(sent).length
        total = Math.max(total, done + Object.keys(after).length)
        onProgress?.(done, total)
        if (!Object.keys(sent).length) break
      }
      lastPushAt = now()
      syncStatus.set({ phase: 'idle', lastSyncAt: storage.state().lastSyncAt, error: undefined })
      return done
    })
  }

  /** Ẩn app / rời trang: gửi nốt một lô nhỏ bằng fetch keepalive. */
  async function flushKeepalive() {
    if (!keys || !running) return
    if (dirty.size) {
      const list = [...dirty]
      dirty.clear()
      diff(list)
    }
    const outbox = storage.outbox()
    const list = Object.keys(outbox).slice(0, 100)
    if (!list.length) return
    const { wire } = await wireItems(list, storage.meta(), outbox, 56_000)
    if (wire.length) pushKeepalive(keys.groupId, keys.authToken, wire)
  }

  /* ───────── Kéo về ───────── */

  async function decodeAll(items: { key: string; data: string | null; iv: string | null; deleted: boolean }[]): Promise<Incoming[]> {
    const out: Incoming[] = []
    let bad = 0
    for (const it of items) {
      try {
        const p = await decryptItem<Payload>(keys!, it.key, it.data ?? '', it.iv ?? '')
        if (!p || typeof p.k !== 'string' || !domainOf(p.k) || typeof p.u !== 'number') throw new Error('payload')
        if ((await serverKey(keys!, p.k)) !== it.key) throw new Error('key')
        const deleted = it.deleted || p.d === 1
        const value = deleted ? undefined : sanitizeValue(p.k, p.v)
        if (!deleted && value === null) throw new Error('value')
        out.push({ key: p.k, u: p.u, deleted, value })
      } catch (e) {
        bad++
        console.warn('[sync] bỏ qua mục hỏng', it.key, e) // i18n-ignore
      }
    }
    if (bad) syncStatus.set({ skipped: syncStatus.get().skipped + bad })
    return out
  }

  /** Áp dụng mục tải về vào store; cập nhật meta / outbox. `base` thay snapshot (khi nhập mã: dữ liệu rỗng). */
  function applyIncoming(list: Incoming[], base?: LearningSnapshot) {
    if (!list.length) return
    const snap = base ?? stores.read()
    const meta = storage.meta()
    const outbox = storage.outbox()
    const domains = new Set(list.map((i) => domainOf(i.key)!))
    const local = new Map<string, unknown>()
    for (const d of domains) for (const [k, v] of collectDomain(d, snap)) local.set(k, v)
    const changes: Change[] = []
    for (const inc of list) {
      const mine = local.get(inc.key)
      const localU = mine === undefined ? undefined : (meta[inc.key]?.[1] ?? 0)
      const r = decide(inc, mine, localU)
      if (r.take) {
        changes.push({ key: inc.key, value: r.value })
        if (r.value === undefined) local.delete(inc.key)
        else local.set(inc.key, r.value)
      }
    }
    const part = applyChanges(snap, changes)
    applying = true
    try {
      stores.write(base ? { ...base, ...part } : part)
    } finally {
      applying = false
    }
    // Sau khi ghi: mục nào giống bản server → đã đồng bộ; khác (máy giữ bản mới hơn / log có thêm lượt) → cần gửi.
    const after = stores.read()
    const cur = new Map<string, unknown>()
    for (const d of domains) for (const [k, v] of collectDomain(d, after)) cur.set(k, v)
    const t = now()
    for (const inc of list) {
      const v = cur.get(inc.key)
      if (inc.deleted) {
        if (v === undefined) {
          meta[inc.key] = ['-', inc.u]
          delete outbox[inc.key]
        } else {
          meta[inc.key] = [hashValue(v), Math.max(inc.u + 1, t)]
          outbox[inc.key] = t
        }
        continue
      }
      if (v === undefined) continue
      const h = hashValue(v)
      if (h === hashValue(inc.value)) {
        meta[inc.key] = [h, inc.u]
        delete outbox[inc.key]
      } else {
        meta[inc.key] = [h, Math.max(meta[inc.key]?.[1] ?? 0, t)]
        outbox[inc.key] = meta[inc.key][1]
      }
    }
    storage.setMeta(meta)
    storage.setOutbox(outbox)
  }

  async function pullPages(api: SyncApi, k: SyncKeys, since: number, onProgress?: (n: number) => void): Promise<{ items: Incoming[]; rev: number }> {
    const items: Incoming[] = []
    let rev = since
    for (;;) {
      const r = await guard(() => api.pull(k.groupId, k.authToken, rev, PULL_PAGE))
      items.push(...(await decodeAll(r.items)))
      if (r.items.length) rev = r.items[r.items.length - 1].rev
      onProgress?.(items.length)
      if (!r.more || !r.items.length) {
        rev = Math.max(rev, r.rev)
        break
      }
    }
    return { items, rev }
  }

  /** Có gì mới trên server (sync_head) thì tải phần rev > lastRev. Trả số mục đã tải. */
  function pull(): Promise<number> {
    return serial(async () => {
      if (!keys) return 0
      const api = await deps.api()
      const st = storage.state()
      const head = await guard(() => api.head(keys!.groupId, keys!.authToken))
      if (head.rev <= st.lastRev) {
        storage.setState({ ...st, lastSyncAt: now() })
        syncStatus.set({ phase: 'idle', lastSyncAt: now(), error: undefined })
        return 0
      }
      // Thay đổi chưa kịp ghi nhận phải vào outbox trước khi so với bản server.
      if (dirty.size) {
        const list = [...dirty]
        dirty.clear()
        diff(list)
      }
      const { items, rev } = await pullPages(api, keys!, st.lastRev)
      applyIncoming(items)
      storage.setState({ lastRev: rev, lastSyncAt: now() })
      syncStatus.set({ phase: 'idle', lastSyncAt: now(), error: undefined })
      if (Object.keys(storage.outbox()).length) schedulePush()
      return items.length
    })
  }

  /** Lỗi mạng → offline; mã không còn hợp lệ → dừng tự động. */
  async function guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      const code = e instanceof SyncError ? e.code : 'network'
      if (code === 'network') syncStatus.set({ phase: 'offline' })
      else syncStatus.set({ phase: 'error', error: code })
      if (code === 'bad_auth') stopTimers()
      throw e
    }
  }

  async function sync(): Promise<void> {
    if (!keys) return
    const online = typeof navigator === 'undefined' || navigator.onLine !== false
    if (!online) {
      syncStatus.set({ phase: 'offline' })
      return
    }
    syncStatus.set({ phase: 'syncing' })
    try {
      if (dirty.size) {
        const list = [...dirty]
        dirty.clear()
        diff(list)
      }
      await pull()
      await push()
      syncStatus.set({ phase: 'idle', lastSyncAt: storage.state().lastSyncAt })
    } catch {
      // trạng thái đã đặt trong guard()
    }
  }

  /* ───────── Vòng đời ───────── */

  function stopTimers() {
    if (pushTimer) clearTimeout(pushTimer)
    if (trackTimer) clearTimeout(trackTimer)
    pushTimer = trackTimer = null
    cleanups.splice(0).forEach((c) => c())
  }

  async function loadKeys(): Promise<boolean> {
    const s = storage.keys()
    if (s) {
      keys = await importKeys(s)
      return true
    }
    const code = storage.code()
    const v = code ? codeVersionOf(code) : null
    if (!code || !v) return false
    const stored = await deriveStoredKeys(code, v, deps.iterations)
    storage.setKeys(stored)
    keys = await importKeys(stored)
    return true
  }

  /** Bắt đầu (máy đã bật đồng bộ): so dữ liệu với meta một lần, gắn theo dõi, kéo + đẩy. */
  async function start(): Promise<void> {
    if (running) return
    if (!(await loadKeys())) return
    running = true
    cleanups.push(stores.subscribe(onStoreChange))
    diff(DOMAINS)
    if (auto && typeof window !== 'undefined') {
      const onVis = () => {
        if (document.visibilityState === 'hidden') {
          // Ẩn app / đổi tab: gửi ngay bằng request thường (biết kết quả); trang bị đóng hẳn thì pagehide gửi keepalive.
          if (dirty.size) {
            const list = [...dirty]
            dirty.clear()
            diff(list)
          }
          if (Object.keys(storage.outbox()).length) void push().catch(() => {})
        } else void sync()
      }
      const onOnline = () => void sync()
      const onHide = () => void flushKeepalive()
      document.addEventListener('visibilitychange', onVis)
      window.addEventListener('online', onOnline)
      window.addEventListener('pagehide', onHide)
      const iv = setInterval(() => {
        if (document.visibilityState !== 'hidden') void sync()
      }, PULL_INTERVAL_MS)
      cleanups.push(() => {
        document.removeEventListener('visibilitychange', onVis)
        window.removeEventListener('online', onOnline)
        window.removeEventListener('pagehide', onHide)
        clearInterval(iv)
      })
    }
    await sync()
  }

  function stop() {
    running = false
    stopTimers()
    dirty.clear()
  }

  async function setup(code: string, stored: StoredKeys) {
    storage.setCode(code)
    storage.setKeys(stored)
    keys = await importKeys(stored)
  }

  /**
   * Máy đầu tiên: tạo mã (trùng nhóm thì tạo mã khác), tạo nhóm, đẩy TOÀN BỘ dữ liệu hiện có theo lô. Trả mã.
   */
  async function enable(onProgress?: (done: number, total: number) => void): Promise<string> {
    stop()
    storage.clear()
    const api = await deps.api()
    const version = currentCodeVersion()
    for (let attempt = 0; ; attempt++) {
      const code = generateCode(SYNC_CODE_LENGTH)
      const stored = await deriveStoredKeys(code, version, deps.iterations)
      try {
        await guard(() => api.create(stored.groupId, stored.authToken, version))
      } catch (e) {
        if (e instanceof SyncError && e.code === 'exists' && attempt < 5) continue
        throw e
      }
      await setup(code, stored)
      storage.setState({ lastRev: 0, lastSyncAt: now() })
      diff(DOMAINS)
      syncStatus.set({ phase: 'syncing', progress: { done: 0, total: Object.keys(storage.outbox()).length } })
      await push((done, total) => {
        syncStatus.set({ progress: { done, total } })
        onProgress?.(done, total)
      })
      syncStatus.set({ phase: 'idle', progress: undefined, lastSyncAt: now() })
      await start()
      return code
    }
  }

  /** Kiểm tra mã (không đổi gì trên máy). */
  async function check(code: string): Promise<{ ok: true; stored: StoredKeys } | { ok: false; error: JoinError }> {
    const v = codeVersionOf(code)
    if (!v) return { ok: false, error: 'bad_code' }
    const stored = await deriveStoredKeys(code, v, deps.iterations)
    try {
      const api = await deps.api()
      await api.head(stored.groupId, stored.authToken)
      return { ok: true, stored }
    } catch (e) {
      const c = e instanceof SyncError ? e.code : 'network'
      return { ok: false, error: c === 'bad_auth' ? 'wrong_code' : c === 'rate_limited' ? 'rate_limited' : c === 'network' ? 'network' : 'server' }
    }
  }

  /**
   * Nhập mã ở máy khác: tải toàn bộ dữ liệu đồng bộ, XÓA dữ liệu học trên máy rồi ghi đè.
   * Gọi sau khi người dùng đã đồng ý (nếu máy có dữ liệu). Tải lỗi giữa chừng → không đổi gì trên máy.
   */
  async function join(code: string, stored: StoredKeys, onProgress?: (n: number) => void): Promise<number> {
    stop()
    const k = await importKeys(stored)
    const api = await deps.api()
    keys = k
    const { items, rev } = await pullPages(api, k, 0, onProgress).catch((e) => {
      keys = null
      throw e
    })
    storage.clear()
    await setup(code, stored)
    applying = true
    try {
      stores.clear()
    } finally {
      applying = false
    }
    const empty: LearningSnapshot = { ...stores.read(), notebooks: { books: [], items: {} } }
    applyIncoming(items, empty)
    storage.setState({ lastRev: rev, lastSyncAt: now() })
    await start()
    return items.length
  }

  /** Tắt trên máy này: giữ dữ liệu học, quên mã. */
  function disable() {
    stop()
    keys = null
    storage.clear()
    syncStatus.set({ phase: 'off', lastSyncAt: 0, error: undefined, progress: undefined, skipped: 0 })
  }

  /** Xóa toàn bộ dữ liệu nhóm trên server rồi tắt đồng bộ trên máy này. */
  async function deleteServer() {
    if (!keys && !(await loadKeys())) return
    const api = await deps.api()
    await api.deleteGroup(keys!.groupId, keys!.authToken)
    disable()
  }

  return {
    start,
    stop,
    enable,
    check,
    join,
    disable,
    deleteServer,
    sync,
    push,
    pull,
    /** Ghi nhận ngay các thay đổi đang chờ (test / trước khi gửi). */
    track: (domains: Iterable<Domain> = DOMAINS) => diff(domains),
    flushKeepalive,
    get running() {
      return running
    },
    /** Dữ liệu đã đồng bộ (test) */
    collect: () => collectAll(stores.read()),
  }
}
export type SyncEngine = ReturnType<typeof createSyncEngine>

let engine: SyncEngine | null = null

/** Engine của app (localStorage + store thật + Supabase). */
export function syncEngine(): SyncEngine {
  engine ??= createSyncEngine({ api: supabaseApi, storage: syncStorage(localStorage), stores: liveStores })
  return engine
}
