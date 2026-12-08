import { useSyncExternalStore } from 'react'
import type { VocabItem } from '../types'
import { hash8 } from './aiWords'
import { readJSON, writeJSON } from './storage'

/**
 * Kho "Từ của tôi" (custom vocab): từ người dùng tự thêm, hiện tại là từ AI gợi ý khi "Tạo sổ tay theo chủ đề"
 * mà không có trong dữ liệu Kotonoha. Id `u-<8 hex>` = FNV-1a của "chữ|cách đọc" (ổn định: lưu lại cùng từ không
 * tạo bản sao; là khóa SRS, sổ tay, URL như id dữ liệu). Học được như từ thường (flashcard, quiz, ôn tập FSRS),
 * tìm kiếm toàn app thấy được, sửa / xóa được. Có trong Xuất / Nhập tiến độ (`backup.customWords`).
 * Khác kho `aw-…` (aiWords: từ khung Hỏi AI gợi ý, không sửa được) — hai kho độc lập, không đổi id của nhau.
 */
export interface CustomWord {
  id: string
  word: string
  /** Kana (hiragana / katakana) */
  reading: string
  /** Nghĩa tiếng Việt */
  meaning: string
  /** Âm Hán Việt, rỗng nếu không có */
  hanViet: string
  /** Từ loại (danh từ / động từ / tính từ / cụm từ) */
  pos?: string
  /** Trình độ AI ước lượng */
  level?: string
  example?: { ja: string; vi: string }
  /** Nguồn: 'ai' = AI tạo, chưa kiểm tra; 'import' = người dùng tự nhập (Nhập từ vựng) */
  src: CustomWordSrc
  /** Chủ đề lúc tạo (để biết từ đến từ đâu) */
  topic?: string
  addedAt: number
  updatedAt: number
}

export type CustomWordSrc = 'ai' | 'import'
export type CustomWordInput = Pick<CustomWord, 'word' | 'reading' | 'meaning' | 'hanViet'> & Partial<Pick<CustomWord, 'pos' | 'level' | 'example' | 'topic' | 'src'>>

export const customWordId = (word: string, reading: string) => `u-${hash8(`${word}|${reading}`)}`
export const isCustomWordId = (id: string) => /^u-[0-9a-f]{8}$/.test(id)

export const customToVocab = (w: CustomWord): VocabItem => ({
  id: w.id,
  word: w.word,
  reading: w.reading,
  meaning: w.meaning,
  ...(w.hanViet ? { hanViet: w.hanViet } : {}),
  ...(w.pos ? { pos: w.pos } : {}),
  ...(w.example ? { example: w.example } : {}),
})

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Đọc kho từ localStorage / file nhập; bỏ mục hỏng. Trả null nếu không phải object. */
export function sanitizeCustomWords(raw: unknown): Record<string, CustomWord> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, CustomWord> = {}
  for (const [id, v] of Object.entries(raw)) {
    if (!isCustomWordId(id) || !v || typeof v !== 'object') continue
    const o = v as Partial<CustomWord>
    const word = str(o.word, 60)
    const meaning = str(o.meaning, 300)
    if (!word || !meaning) continue
    const ex = o.example && typeof o.example === 'object' ? { ja: str(o.example.ja, 300), vi: str(o.example.vi, 500) } : null
    out[id] = {
      id,
      word,
      reading: str(o.reading, 60),
      meaning,
      hanViet: str(o.hanViet, 60),
      ...(str(o.pos, 30) ? { pos: str(o.pos, 30) } : {}),
      ...(str(o.level, 10) ? { level: str(o.level, 10) } : {}),
      ...(ex?.ja ? { example: ex } : {}),
      src: o.src === 'import' ? 'import' : 'ai',
      ...(str(o.topic, 60) ? { topic: str(o.topic, 60) } : {}),
      addedAt: isNum(o.addedAt) ? o.addedAt : 0,
      updatedAt: isNum(o.updatedAt) ? o.updatedAt : isNum(o.addedAt) ? o.addedAt : 0,
    }
  }
  return out
}

/** Gộp khi nhập: thêm từ chưa có; từ có ở cả hai thì giữ bản sửa sau (updatedAt lớn hơn). */
export function mergeCustomWords(current: Record<string, CustomWord>, incoming: Record<string, CustomWord>) {
  const map = { ...current }
  let added = 0
  let updated = 0
  for (const [id, w] of Object.entries(incoming)) {
    const mine = map[id]
    if (!mine) {
      map[id] = w
      added++
    } else if (w.updatedAt > mine.updatedAt) {
      map[id] = w
      updated++
    }
  }
  return { map, added, updated }
}

/** Thêm từ (đã có cùng id thì giữ bản đang có, không ghi đè chỗ người dùng đã sửa). Hàm thuần. */
export function addCustomWords(state: Record<string, CustomWord>, list: readonly CustomWordInput[], now: number) {
  const next = { ...state }
  const ids: string[] = []
  for (const w of list) {
    const id = customWordId(w.word, w.reading)
    ids.push(id)
    if (next[id]) continue
    next[id] = sanitizeCustomWords({ [id]: { ...w, id, src: w.src ?? 'ai', addedAt: now, updatedAt: now } })?.[id] ?? next[id]
  }
  return { state: next, ids }
}

let state: Record<string, CustomWord> = sanitizeCustomWords(readJSON<unknown>('custom-words', null)) ?? {}
const listeners = new Set<() => void>()
function commit(next: Record<string, CustomWord>) {
  state = next
  writeJSON('custom-words', state)
  listeners.forEach((l) => l())
}

export const customVocab = {
  subscribe(l: () => void) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
  getSnapshot: () => state,
  get: (id: string): CustomWord | undefined => state[id],
  /** Lưu nhiều từ một lần; trả id theo đúng thứ tự. */
  saveMany(list: readonly CustomWordInput[]): string[] {
    const r = addCustomWords(state, list, Date.now())
    if (r.ids.some((id) => r.state[id] !== state[id])) commit(r.state)
    return r.ids
  },
  /** Sửa nghĩa / Hán Việt / từ loại / câu ví dụ / nguồn (không đổi chữ và cách đọc: id là khóa SRS, sổ tay). */
  update(id: string, patch: Partial<Pick<CustomWord, 'meaning' | 'hanViet' | 'pos' | 'example' | 'src'>>) {
    const cur = state[id]
    if (!cur) return
    const next = sanitizeCustomWords({ [id]: { ...cur, ...patch, updatedAt: Date.now() } })?.[id]
    if (next) commit({ ...state, [id]: next })
  },
  remove(id: string) {
    if (!state[id]) return
    const next = { ...state }
    delete next[id]
    commit(next)
  },
  replace: (next: Record<string, CustomWord>) => commit(next),
}

export const useCustomWords = () => useSyncExternalStore(customVocab.subscribe, customVocab.getSnapshot)
