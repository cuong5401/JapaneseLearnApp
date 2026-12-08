/**
 * "Ngày học" theo múi giờ hiện tại của máy, bắt đầu lúc DAY_START_HOUR giờ sáng (không phải 0h): ôn lúc 1h đêm
 * vẫn tính vào hôm trước. Dùng cho giới hạn thẻ mới / lượt ôn mỗi ngày, dự báo, lịch sử ôn theo ngày (đồng bộ).
 * Thời điểm lưu luôn là ms UTC; chỉ cách chia ngày phụ thuộc múi giờ máy (đúng cả ở Nhật và Việt Nam).
 */
export const DAY_START_HOUR = 4

/** Mốc bắt đầu ngày học chứa `ms` (ms UTC). */
export function dayStart(ms: number): number {
  const d = new Date(ms)
  if (d.getHours() < DAY_START_HOUR) d.setDate(d.getDate() - 1)
  d.setHours(DAY_START_HOUR, 0, 0, 0)
  return d.getTime()
}

/** Khóa ngày học "yyyy-mm-dd" của `ms`. */
export function dayKey(ms: number): string {
  const d = new Date(dayStart(ms))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
