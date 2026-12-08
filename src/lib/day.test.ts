import { describe, expect, it } from 'vitest'
import { dayKey, dayStart } from './day'

describe('ngày học bắt đầu 4:00', () => {
  it('3:59 thuộc hôm trước, 4:00 là ngày mới', () => {
    expect(dayKey(new Date(2026, 11, 8, 3, 59).getTime())).toBe('2026-12-07')
    expect(dayKey(new Date(2026, 11, 8, 4, 0).getTime())).toBe('2026-12-08')
    expect(dayKey(new Date(2026, 11, 8, 23, 59).getTime())).toBe('2026-12-08')
  })
  it('mốc đầu ngày', () => {
    expect(dayStart(new Date(2026, 0, 1, 2).getTime())).toBe(new Date(2025, 11, 31, 4).getTime())
    expect(dayStart(new Date(2026, 0, 1, 12).getTime())).toBe(new Date(2026, 0, 1, 4).getTime())
  })
})
