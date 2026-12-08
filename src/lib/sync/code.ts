import { SYNC_CODE_LENGTH } from './config'

/**
 * Bảng ký tự của mã: A–Z và 2–9, bỏ 0 O 1 I L (dễ nhầm khi đọc / gõ) → 31 ký tự.
 * Lấy mẫu bằng crypto.getRandomValues + loại bỏ (rejection sampling) nên mọi ký tự đều đồng xác suất.
 */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const ALLOWED = new Set(CODE_ALPHABET)
/** Byte < LIMIT mới dùng (bội lớn nhất của 31 không vượt 256) để không lệch. */
const LIMIT = 256 - (256 % CODE_ALPHABET.length)

export function generateCode(length = SYNC_CODE_LENGTH, random: (a: Uint8Array<ArrayBuffer>) => Uint8Array = (a) => crypto.getRandomValues(a)): string {
  let out = ''
  while (out.length < length) {
    for (const b of random(new Uint8Array(length * 2))) {
      if (b < LIMIT && out.length < length) out += CODE_ALPHABET[b % CODE_ALPHABET.length]
    }
  }
  return out
}

/** Chuẩn hóa chữ người dùng gõ / dán: viết hoa, bỏ gạch nối, khoảng trắng và ký tự ngoài bảng; cắt tối đa `max` ký tự. */
export function normalizeCode(input: string, max = 12): string {
  let out = ''
  for (const ch of input.toUpperCase()) {
    if (ALLOWED.has(ch)) out += ch
    if (out.length >= max) break
  }
  return out
}

/** Hiển thị theo nhóm 3 ký tự: K7Q-9XM, ABC-DEF-GHJ-KMN. */
export function formatCode(code: string): string {
  return (code.match(/.{1,3}/g) ?? []).join('-')
}

/** Che bớt để hiện trên màn hình: K7Q-•••. */
export function maskCode(code: string): string {
  return formatCode(code.slice(0, 3) + '•'.repeat(Math.max(0, code.length - 3)))
}
