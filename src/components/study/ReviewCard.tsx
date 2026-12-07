import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import { useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from 'react'
import { BookmarkButton } from '../notebook/BookmarkButton'
import { useDockQuiet } from '../../lib/ai/dock'
import type { EntryCard } from './faces'
import type { FacesRenderer } from './faces'
import { DRAG_SLOP, RIGHT_ZONES, releaseGrade, swipeProgress, zoneAt, type RightGrade } from '../../lib/reviewSwipe'
import type { Grade } from '../../types'
import { t } from '../../i18n'

export interface ReviewCardHandle {
  /** Lắc nhẹ thẻ (vuốt khi chưa lật). */
  nudge: () => void
}

interface Gesture {
  id: number
  x0: number
  y0: number
  /** Đã nhận là kéo ngang (thẻ chạy theo tay) */
  active: boolean
  lastX: number
  lastT: number
  vx: number
  rect: DOMRect
}

/** Phần tử bên trong thẻ tự xử lý chạm (nút nghe, lưu sổ tay, link): không kéo, không lật. */
/** Kéo dọc gấp chừng này lần kéo ngang thì coi là cuộn trang. */
const VERTICAL_BIAS = 1.5

const OWN_POINTER = 'a, button:not([data-flip-card]), input, textarea, select, [data-no-swipe]'

/**
 * Thẻ ôn tập: chạm để lật (hiệu ứng 3D và mặt thẻ dùng chung với FlashcardSession), đã lật thì vuốt để chấm.
 * Vuốt trái = Quên (vùng đỏ mép trái); vuốt phải = 3 ô Khó / Nhớ / Dễ ở mép phải, ô ngang ngón tay sáng lên.
 * Quy tắc chọn ô và ngưỡng ở `src/lib/reviewSwipe.ts`.
 */
export function ReviewCard({
  card,
  faces,
  label,
  flipped,
  onFlip,
  onGrade,
  onNeedFlip,
  gradeLabels,
  delays,
  ref,
}: {
  card: EntryCard
  faces: FacesRenderer<EntryCard>
  label: string
  flipped: boolean
  onFlip: () => void
  onGrade: (q: Grade) => void
  /** Vuốt khi chưa lật */
  onNeedFlip: () => void
  /** Nhãn 4 mức chấm, theo thứ tự Quên / Khó / Nhớ / Dễ */
  gradeLabels: readonly string[]
  /** Khoảng thời gian tới lần ôn tiếp theo, cùng thứ tự */
  delays: readonly string[]
  ref?: Ref<ReviewCardHandle>
}) {
  // Đang vuốt thẻ: tab "Hỏi AI" thu nhỏ, mờ đi, không đè ô chấm ở mép phải.
  useDockQuiet()
  const reduce = useReducedMotion()
  const x = useMotionValue(0)
  const rotate = useTransform(x, [-320, 320], reduce ? [0, 0] : [-8, 8])
  const width = useRef(1)
  const leftOpacity = useTransform(x, (v) => (v < 0 ? swipeProgress(v, width.current) : 0))
  const rightOpacity = useTransform(x, (v) => (v > 0 ? swipeProgress(v, width.current) : 0))
  const [zone, setZone] = useState<RightGrade>(3)
  const zoneRef = useRef<RightGrade>(3)
  const area = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  // Vừa kéo xong: cú click đi kèm lúc thả tay không được lật thẻ.
  const suppressClick = useRef(false)
  const leaving = useRef(false)

  useImperativeHandle(ref, () => ({
    nudge: () => {
      if (reduce || leaving.current) return
      animate(x, [0, 10, -8, 4, 0], { duration: 0.32 })
    },
  }))

  // Đang kéo thẻ thì chặn trang cuộn (touch-action pan-y chỉ cho phép cuộn dọc lúc bắt đầu chạm).
  useEffect(() => {
    const el = area.current
    if (!el) return
    const onTouchMove = (e: TouchEvent) => {
      if (gesture.current?.active && e.cancelable) e.preventDefault()
    }
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => el.removeEventListener('touchmove', onTouchMove)
  }, [])

  const springBack = () => animate(x, 0, { type: 'spring', stiffness: 500, damping: 32 })

  const commit = (q: Grade) => {
    leaving.current = true
    if (reduce) return onGrade(q)
    const dir = q === 1 ? -1 : 1
    animate(x, dir * (width.current + 240), { duration: 0.22, ease: [0.4, 0, 1, 1] }).then(() => onGrade(q))
  }

  const onPointerDown = (e: ReactPointerEvent) => {
    suppressClick.current = false
    if (leaving.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    if (e.target instanceof Element && e.target.closest(OWN_POINTER)) return
    const rect = area.current!.getBoundingClientRect()
    width.current = rect.width
    gesture.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, active: false, lastX: e.clientX, lastT: e.timeStamp, vx: 0, rect }
    zoneRef.current = zoneAt(e.clientY, rect.top, rect.height)
    setZone(zoneRef.current)
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    const g = gesture.current
    if (!g || e.pointerId !== g.id) return
    const dx = e.clientX - g.x0
    const dy = e.clientY - g.y0
    if (!g.active) {
      if (Math.abs(dx) < DRAG_SLOP && Math.abs(dy) < DRAG_SLOP) return
      suppressClick.current = true
      // Kéo dọc rõ ràng: để trang cuộn, không phải vuốt chấm (kéo chéo vẫn tính là vuốt).
      if (Math.abs(dy) > Math.abs(dx) * VERTICAL_BIAS) {
        gesture.current = null
        return
      }
      if (!flipped) {
        gesture.current = null
        onNeedFlip()
        return
      }
      g.active = true
      area.current?.setPointerCapture?.(e.pointerId)
    }
    const dt = e.timeStamp - g.lastT
    if (dt > 0) g.vx = ((e.clientX - g.lastX) / dt) * 1000
    g.lastX = e.clientX
    g.lastT = e.timeStamp
    x.set(dx)
    const z = zoneAt(e.clientY, g.rect.top, g.rect.height)
    if (z !== zoneRef.current) {
      zoneRef.current = z
      setZone(z)
      if (dx > 0) navigator.vibrate?.(10)
    }
  }

  const onPointerUp = (e: ReactPointerEvent) => {
    const g = gesture.current
    if (!g || e.pointerId !== g.id) return
    gesture.current = null
    if (!g.active) return
    // Dừng tay một lúc trước khi thả thì không tính là vuốt nhanh.
    const vx = e.timeStamp - g.lastT > 80 ? 0 : g.vx
    const q = releaseGrade({ flipped, dx: e.clientX - g.x0, vx, width: g.rect.width, zone: zoneRef.current })
    if (q) commit(q)
    else springBack()
  }

  const onPointerCancel = (e: ReactPointerEvent) => {
    const g = gesture.current
    if (!g || e.pointerId !== g.id) return
    gesture.current = null
    if (g.active) springBack()
  }

  return (
    <div
      ref={area}
      data-review-card
      data-flipped={flipped || undefined}
      className="relative h-[clamp(22rem,58vh,27rem)] touch-pan-y select-none [&_[data-flip-hint]]:hidden"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <motion.div
        className={`absolute inset-0 origin-bottom ${flipped ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
        style={{ x, rotate }}
        data-flashcard-top
      >
        {/* Nút lật phủ cả thẻ; mặt thẻ nằm trên nhưng không nhận chạm (trừ nút / link bên trong) → không lồng nút. */}
        <button
          type="button"
          aria-label={t('review.latThe')}
          aria-description={label}
          data-flip-card
          className="absolute inset-0 cursor-[inherit] touch-pan-y rounded-2xl"
          onClick={() => {
            if (suppressClick.current) {
              suppressClick.current = false
              return
            }
            onFlip()
          }}
        />
        <div className="pointer-events-none relative h-full [&_a]:pointer-events-auto [&_button]:pointer-events-auto">{faces(card, flipped)}</div>
        <div className="absolute top-2 right-2 z-10">
          <BookmarkButton itemRef={card.id} label={label} size="sm" />
        </div>
      </motion.div>

      {/* Vùng chấm cố định ở mép thẻ, đậm dần theo khoảng kéo. */}
      <motion.div
        aria-hidden
        data-swipe-forget
        style={{ opacity: leftOpacity }}
        className="pointer-events-none absolute inset-y-0 left-0 z-20 flex w-[34%] flex-col items-center justify-center rounded-2xl border-2 border-beni bg-beni-soft text-beni"
      >
        <span className="text-xl font-bold">{gradeLabels[0]}</span>
        <span className="text-xs">{delays[0]}</span>
      </motion.div>
      <motion.div
        aria-hidden
        style={{ opacity: rightOpacity }}
        className="pointer-events-none absolute inset-y-0 right-0 z-20 flex w-[40%] flex-col gap-1.5"
      >
        {RIGHT_ZONES.map((q) => {
          const on = q === zone
          const tone = q === 4 ? 'border-matsu bg-matsu text-on-ai' : 'border-ai bg-ai text-on-ai'
          return (
            <div
              key={q}
              data-swipe-zone={q}
              data-active={on || undefined}
              className={`flex flex-1 flex-col items-center justify-center rounded-xl border-2 px-2 text-center transition-[background-color,color,transform] duration-100 ${
                on ? `${tone} scale-[1.03]` : 'border-line bg-surface text-muted'
              }`}
            >
              <span className="text-base font-bold">{t('review.zoneLabel', { grade: gradeLabels[q - 1], delay: delays[q - 1] })}</span>
            </div>
          )
        })}
      </motion.div>
    </div>
  )
}
