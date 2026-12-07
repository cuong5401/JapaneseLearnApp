import type { Grade } from '../types'

/**
 * Vuốt để chấm ở trang Ôn tập (logic thuần, không React).
 * - Chỉ khi thẻ đã lật sang mặt sau.
 * - Vuốt trái = Quên. Vuốt phải: 3 ô xếp dọc ở mép phải (Khó / Nhớ / Dễ, từ trên xuống), ô ngang với vị trí
 *   ngón tay hiện tại (trục dọc, chia đều chiều cao vùng thẻ) được chọn.
 * - Thả khi đã kéo quá ngưỡng (30% chiều rộng thẻ) hoặc vuốt nhanh cùng chiều → chấm; chưa đủ → bật về.
 */

/** Tỷ lệ chiều rộng thẻ phải kéo qua để chấm khi thả tay. */
export const SWIPE_RATIO = 0.3
/** Vuốt nhanh (px/giây) cùng chiều kéo cũng tính là qua ngưỡng. */
export const SWIPE_FLICK = 600
/** Vuốt nhanh phải kéo tối thiểu chừng này (px) để không chấm nhầm khi chạm. */
export const FLICK_MIN = 32
/** Di chuyển ít hơn chừng này (px) vẫn coi là chạm (lật thẻ), không phải kéo. */
export const DRAG_SLOP = 8

/** 3 ô vuốt phải, từ trên xuống. */
export const RIGHT_ZONES = [2, 3, 4] as const satisfies readonly Grade[]
export type RightGrade = (typeof RIGHT_ZONES)[number]

/** Ô đang chọn theo vị trí Y của ngón tay so với vùng thẻ (top, height). Ra ngoài vùng thì kẹp về ô đầu / cuối. */
export function zoneAt(y: number, top: number, height: number): RightGrade {
  if (!(height > 0)) return 3
  const i = Math.floor(((y - top) / height) * RIGHT_ZONES.length)
  return RIGHT_ZONES[Math.min(RIGHT_ZONES.length - 1, Math.max(0, i))]
}

/** Đã kéo qua ngưỡng chấm theo chiều của dx chưa. */
export function pastThreshold(dx: number, vx: number, width: number): boolean {
  if (dx === 0) return false
  if (Math.abs(dx) >= width * SWIPE_RATIO) return true
  return Math.abs(dx) >= FLICK_MIN && Math.sign(vx) === Math.sign(dx) && Math.abs(vx) >= SWIPE_FLICK
}

export interface SwipeRelease {
  /** Thẻ đã lật sang mặt sau chưa */
  flipped: boolean
  /** Khoảng kéo ngang (px, dương = phải) */
  dx: number
  /** Vận tốc ngang lúc thả (px/giây) */
  vx: number
  /** Chiều rộng thẻ (px) */
  width: number
  /** Ô đang sáng khi vuốt phải */
  zone: RightGrade
}

/** Mức chấm khi thả tay, `null` = không chấm (bật về). */
export function releaseGrade({ flipped, dx, vx, width, zone }: SwipeRelease): Grade | null {
  if (!flipped || !pastThreshold(dx, vx, width)) return null
  return dx < 0 ? 1 : zone
}

/** Độ đậm (0–1) của vùng chấm theo khoảng kéo: đủ ngưỡng = 1. */
export function swipeProgress(dx: number, width: number): number {
  const full = width * SWIPE_RATIO
  return full > 0 ? Math.min(1, Math.abs(dx) / full) : 0
}
