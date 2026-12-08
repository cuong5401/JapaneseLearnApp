/**
 * Cấu hình đồng bộ giữa các thiết bị (Supabase). Không có 2 biến môi trường thì tính năng ẩn hoàn toàn.
 * Biến đọc lúc build: GitHub Actions Variables (vars.VITE_SUPABASE_URL / vars.VITE_SUPABASE_ANON_KEY), máy dev: .env.local.
 */
export const SUPABASE_URL: string = (import.meta.env?.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
export const SUPABASE_KEY: string = (import.meta.env?.VITE_SUPABASE_ANON_KEY ?? '').trim()
export const SYNC_CONFIGURED = Boolean(SUPABASE_URL && SUPABASE_KEY)

/**
 * Độ dài mã cho mã MỚI tạo. Nâng lên 12 ký tự: đổi thành 12 (phiên bản 2 đã khai báo sẵn); mã cũ 6 ký tự vẫn dùng được
 * vì phiên bản nhận theo độ dài mã (`codeVersionOf`) và server lưu `code_version` của từng nhóm.
 */
export const SYNC_CODE_LENGTH = 6

export const CODE_VERSIONS = {
  1: { length: 6 },
  2: { length: 12 },
} as const
export type CodeVersion = keyof typeof CODE_VERSIONS

/** Phiên bản mã theo độ dài (sau khi chuẩn hóa: chỉ ký tự trong bảng, không gạch nối). Không khớp phiên bản nào → null. */
export function codeVersionOf(code: string): CodeVersion | null {
  for (const [v, c] of Object.entries(CODE_VERSIONS)) if (c.length === code.length) return Number(v) as CodeVersion
  return null
}

/** Phiên bản cho mã mới tạo. */
export function currentCodeVersion(length = SYNC_CODE_LENGTH): CodeVersion {
  const v = Object.entries(CODE_VERSIONS).find(([, c]) => c.length === length)
  if (!v) throw new Error(`SYNC_CODE_LENGTH ${length} không khớp phiên bản mã nào`) // i18n-ignore
  return Number(v[0]) as CodeVersion
}

/** Gom thay đổi ~10 giây rồi gửi; khi học liên tục tối đa 1 lần / 30 giây. Kiểm tra có gì mới mỗi 5 phút. */
export const PUSH_DELAY_MS = 10_000
export const PUSH_MIN_INTERVAL_MS = 30_000
export const PULL_INTERVAL_MS = 5 * 60_000
/** Giới hạn khớp với SQL (supabase/migrations/001_sync.sql). */
export const MAX_ITEMS_PER_PUSH = 500
export const MAX_ITEM_BYTES = 64 * 1024
export const PULL_PAGE = 500
