import type { StoredKeys } from './crypto'

/**
 * Trạng thái đồng bộ của MÁY NÀY, ngoài tiền tố `jla:v1:` → không vào file Xuất tiến độ, không bị xóa khi xóa dữ liệu học:
 *   jla:sync:code    mã đồng bộ (chuẩn hóa, không gạch)
 *   jla:sync:keys    khóa suy ra từ mã (để không chạy PBKDF2 mỗi lần mở app)
 *   jla:sync:state   { lastRev, lastSyncAt }
 *   jla:sync:outbox  { key: updatedAt } mục chờ gửi
 *   jla:sync:meta    { key: [hash, updatedAt] } bản đã đồng bộ / đã biết của từng mục ('-' = đã xóa)
 */
export const SYNC_PREFIX = 'jla:sync:'
export const CODE_KEY = SYNC_PREFIX + 'code'

export interface SyncState {
  lastRev: number
  lastSyncAt: number
}

export type Meta = Record<string, [hash: string, u: number]>
export type Outbox = Record<string, number>

export interface KV {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem(k: string): void
}

/** Kho nhỏ quanh localStorage (tiêm được trong test). */
export function syncStorage(kv: KV) {
  const read = <T>(k: string, def: T): T => {
    try {
      const raw = kv.getItem(SYNC_PREFIX + k)
      return raw ? (JSON.parse(raw) as T) : def
    } catch {
      return def
    }
  }
  const write = (k: string, v: unknown) => {
    try {
      kv.setItem(SYNC_PREFIX + k, JSON.stringify(v))
    } catch {
      // bộ nhớ đầy: bỏ qua, lần sau đồng bộ lại toàn bộ khác biệt
    }
  }
  return {
    code: () => kv.getItem(CODE_KEY),
    keys: () => read<StoredKeys | null>('keys', null),
    state: () => read<SyncState>('state', { lastRev: 0, lastSyncAt: 0 }),
    outbox: () => read<Outbox>('outbox', {}),
    meta: () => read<Meta>('meta', {}),
    setCode: (c: string) => kv.setItem(CODE_KEY, c),
    setKeys: (k: StoredKeys) => write('keys', k),
    setState: (s: SyncState) => write('state', s),
    setOutbox: (o: Outbox) => write('outbox', o),
    setMeta: (m: Meta) => write('meta', m),
    clear() {
      for (const k of ['code', 'keys', 'state', 'outbox', 'meta']) kv.removeItem(SYNC_PREFIX + k)
    },
  }
}
export type SyncStorage = ReturnType<typeof syncStorage>

/** Máy này đã bật đồng bộ chưa (đọc nhanh, không nạp module đồng bộ). */
export function syncEnabledHere(): boolean {
  try {
    return Boolean(localStorage.getItem(CODE_KEY))
  } catch {
    return false
  }
}
