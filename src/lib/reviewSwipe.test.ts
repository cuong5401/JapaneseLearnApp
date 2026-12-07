import { describe, expect, it } from 'vitest'
import { pastThreshold, releaseGrade, swipeProgress, zoneAt } from './reviewSwipe'

describe('zoneAt: chọn ô Khó / Nhớ / Dễ theo vị trí Y', () => {
  const top = 100
  const h = 300
  it('biên trên, giữa, dưới', () => {
    expect(zoneAt(100, top, h)).toBe(2)
    expect(zoneAt(150, top, h)).toBe(2)
    expect(zoneAt(199.9, top, h)).toBe(2)
    expect(zoneAt(200, top, h)).toBe(3)
    expect(zoneAt(250, top, h)).toBe(3)
    expect(zoneAt(299.9, top, h)).toBe(3)
    expect(zoneAt(300, top, h)).toBe(4)
    expect(zoneAt(350, top, h)).toBe(4)
    expect(zoneAt(400, top, h)).toBe(4)
  })
  it('ngoài vùng thẻ thì kẹp về ô đầu / cuối', () => {
    expect(zoneAt(-50, top, h)).toBe(2)
    expect(zoneAt(900, top, h)).toBe(4)
  })
  it('chiều cao 0 → Nhớ', () => {
    expect(zoneAt(10, 0, 0)).toBe(3)
  })
})

describe('ngưỡng kéo', () => {
  const w = 400 // ngưỡng 120px
  it('kéo đủ 30% chiều rộng', () => {
    expect(pastThreshold(119, 0, w)).toBe(false)
    expect(pastThreshold(120, 0, w)).toBe(true)
    expect(pastThreshold(-120, 0, w)).toBe(true)
    expect(pastThreshold(0, 2000, w)).toBe(false)
  })
  it('vuốt nhanh cùng chiều, đủ xa tối thiểu', () => {
    expect(pastThreshold(40, 900, w)).toBe(true)
    expect(pastThreshold(-40, -900, w)).toBe(true)
    expect(pastThreshold(40, -900, w)).toBe(false)
    expect(pastThreshold(20, 900, w)).toBe(false)
    expect(pastThreshold(40, 300, w)).toBe(false)
  })
  it('độ đậm vùng chấm', () => {
    expect(swipeProgress(0, w)).toBe(0)
    expect(swipeProgress(60, w)).toBe(0.5)
    expect(swipeProgress(-500, w)).toBe(1)
  })
})

describe('releaseGrade', () => {
  const base = { flipped: true, vx: 0, width: 400, zone: 3 as const }
  it('không chấm khi chưa lật', () => {
    expect(releaseGrade({ ...base, flipped: false, dx: 300 })).toBeNull()
    expect(releaseGrade({ ...base, flipped: false, dx: -300 })).toBeNull()
  })
  it('kéo ngắn → bật về', () => {
    expect(releaseGrade({ ...base, dx: 50 })).toBeNull()
    expect(releaseGrade({ ...base, dx: -50 })).toBeNull()
  })
  it('trái = Quên, phải = ô đang sáng', () => {
    expect(releaseGrade({ ...base, dx: -200, zone: 4 })).toBe(1)
    expect(releaseGrade({ ...base, dx: 200, zone: 2 })).toBe(2)
    expect(releaseGrade({ ...base, dx: 200, zone: 3 })).toBe(3)
    expect(releaseGrade({ ...base, dx: 200, zone: 4 })).toBe(4)
  })
})
