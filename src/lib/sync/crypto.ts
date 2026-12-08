import type { CodeVersion } from './config'

/**
 * Từ mã đồng bộ suy ra (Web Crypto): PBKDF2-SHA256 nhiều vòng → khóa gốc → HKDF-SHA256 tách 4 khóa:
 *  - groupId: khóa dòng nhóm trên server (hex 32 ký tự);
 *  - authToken: chứng minh quyền đọc / ghi (server chỉ lưu SHA-256 của nó);
 *  - enc: khóa AES-GCM 256 mã hóa nội dung từng mục trước khi gửi;
 *  - name: khóa HMAC băm tên mục ("srs:n5-…" → chuỗi ngẫu nhiên) để server không thấy đang học từ nào.
 * Mã gốc, khóa enc / name không bao giờ rời máy.
 */
export const PBKDF2_ITERATIONS = 600_000

export interface SyncKeys {
  groupId: string
  authToken: string
  enc: CryptoKey
  name: CryptoKey
}

/** Dạng lưu được (localStorage) để không phải chạy PBKDF2 mỗi lần mở app. */
export interface StoredKeys {
  v: CodeVersion
  groupId: string
  authToken: string
  enc: string
  name: string
}

const te = new TextEncoder()
const td = new TextDecoder()

export function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')

async function hkdfBits(base: CryptoKey, info: string, bits: number): Promise<Uint8Array<ArrayBuffer>> {
  const buf = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode(`kotonoha-sync:${info}`) }, base, bits)
  return new Uint8Array(buf)
}

/** Suy khóa thô (để lưu) từ mã đã chuẩn hóa. `iterations` chỉ đổi trong test. */
export async function deriveStoredKeys(code: string, version: CodeVersion, iterations = PBKDF2_ITERATIONS): Promise<StoredKeys> {
  const pw = await crypto.subtle.importKey('raw', te.encode(code), 'PBKDF2', false, ['deriveBits'])
  const master = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(`kotonoha-sync/v${version}`), iterations }, pw, 256)
  const base = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits'])
  const [group, auth, enc, name] = await Promise.all([hkdfBits(base, 'group', 128), hkdfBits(base, 'auth', 256), hkdfBits(base, 'enc', 256), hkdfBits(base, 'name', 256)])
  return { v: version, groupId: hex(group), authToken: b64url(auth), enc: b64url(enc), name: b64url(name) }
}

export async function importKeys(s: StoredKeys): Promise<SyncKeys> {
  const [enc, name] = await Promise.all([
    crypto.subtle.importKey('raw', fromB64url(s.enc), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']),
    crypto.subtle.importKey('raw', fromB64url(s.name), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  ])
  return { groupId: s.groupId, authToken: s.authToken, enc, name }
}

/** Tên mục trên server: HMAC(name, key gốc), 22 ký tự base64url (128 bit). */
export async function serverKey(keys: SyncKeys, key: string): Promise<string> {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', keys.name, te.encode(key)))
  return b64url(sig.subarray(0, 16))
}

/** Mã hóa JSON của một mục; AAD = tên mục trên server (không tráo được nội dung giữa các mục). */
export async function encryptItem(keys: SyncKeys, sKey: string, payload: unknown): Promise<{ data: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(sKey) }, keys.enc, te.encode(JSON.stringify(payload)))
  return { data: b64url(new Uint8Array(ct)), iv: b64url(iv) }
}

/** Giải mã; sai khóa / dữ liệu hỏng → ném lỗi. */
export async function decryptItem<T = unknown>(keys: SyncKeys, sKey: string, data: string, iv: string): Promise<T> {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(iv), additionalData: te.encode(sKey) }, keys.enc, fromB64url(data))
  return JSON.parse(td.decode(pt)) as T
}

/** SHA-256 hex (server lưu bản băm của authToken; dùng trong mock server). */
export async function sha256Hex(s: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s))))
}
