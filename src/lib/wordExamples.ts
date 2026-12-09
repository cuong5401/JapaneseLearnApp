import { useSyncExternalStore } from 'react'
import { isCurrentId } from '../data'
import { isAiWordId } from './aiWords'
import { isCustomWordId } from './customVocab'
import { readJSON, writeJSON } from './storage'

/**
 * Kho "câu ví dụ của từ" (`jla:v1:word-examples`): mỗi từ một câu, tự tìm trên mạng (Tatoeba, dịch máy sang tiếng Việt)
 * hoặc người dùng chọn ("Lưu làm ví dụ"). Đồng bộ (`wx:<id>`) và có trong Xuất / Nhập tiến độ.
 * Chỉ dùng khi từ không có ví dụ trong dữ liệu và chưa lưu câu nào trong sổ tay (xem `exampleSource.ts`).
 */
export type ExampleTrLang = 'vi' | 'en'
/** Ai dịch: có sẵn trong nguồn (Tatoeba), Gemini, MyMemory */
export type ExampleTrBy = 'source' | 'gemini' | 'mymemory'
export type WordExampleSrc = 'tatoeba' | 'ai' | 'import' | 'user'

export interface WordExample {
  ja: string
  /** Bản dịch (rỗng nếu chưa có) */
  tr: string
  trLang: ExampleTrLang
  trBy?: ExampleTrBy
  src: WordExampleSrc
  /** Id câu Tatoeba (ghi nguồn) */
  tid?: number
  /** Thời điểm lưu (ms UTC) */
  at: number
}

export const LIMITS = { ja: 300, tr: 500 } as const

const SRCS: readonly WordExampleSrc[] = ['tatoeba', 'ai', 'import', 'user']
const TR_BY: readonly ExampleTrBy[] = ['source', 'gemini', 'mymemory']
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Id có thể có câu ví dụ: id dữ liệu / thuật ngữ, "Từ của tôi", từ AI gợi ý. */
export const isExampleId = (id: string) => isCurrentId(id) || isCustomWordId(id) || isAiWordId(id)

export function sanitizeWordExample(v: unknown): WordExample | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Partial<WordExample>
  const ja = str(o.ja, LIMITS.ja)
  if (!ja) return null
  const tr = str(o.tr, LIMITS.tr)
  const trBy = TR_BY.includes(o.trBy as ExampleTrBy) ? o.trBy : undefined
  return {
    ja,
    tr,
    trLang: o.trLang === 'vi' ? 'vi' : 'en',
    ...(trBy ? { trBy } : {}),
    src: SRCS.includes(o.src as WordExampleSrc) ? (o.src as WordExampleSrc) : 'tatoeba',
    ...(Number.isInteger(o.tid) && (o.tid as number) > 0 ? { tid: o.tid } : {}),
    at: isNum(o.at) ? o.at : 0,
  }
}

/** Đọc kho từ localStorage / file nhập; bỏ mục hỏng. Trả null nếu không phải object. */
export function sanitizeWordExamples(raw: unknown): Record<string, WordExample> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, WordExample> = {}
  for (const [id, v] of Object.entries(raw)) {
    if (!isExampleId(id)) continue
    const ex = sanitizeWordExample(v)
    if (ex) out[id] = ex
  }
  return out
}

/** Gộp khi nhập file: thêm câu chưa có; từ có ở cả hai thì giữ câu lưu sau (at lớn hơn). */
export function mergeWordExamples(current: Record<string, WordExample>, incoming: Record<string, WordExample>) {
  const map = { ...current }
  let added = 0
  let updated = 0
  for (const [id, ex] of Object.entries(incoming)) {
    const mine = map[id]
    if (!mine || ex.at > mine.at) {
      map[id] = ex
      if (mine) updated++
      else added++
    }
  }
  return { map, added, updated }
}

let state: Record<string, WordExample> = sanitizeWordExamples(readJSON<unknown>('word-examples', null)) ?? {}
const listeners = new Set<() => void>()
function commit(next: Record<string, WordExample>) {
  state = next
  writeJSON('word-examples', state)
  listeners.forEach((l) => l())
}

export const wordExamples = {
  subscribe(l: () => void) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
  getSnapshot: () => state,
  get: (id: string): WordExample | undefined => state[id],
  set(id: string, ex: Omit<WordExample, 'at'> & { at?: number }) {
    const clean = sanitizeWordExample({ ...ex, at: ex.at ?? Date.now() })
    if (clean && isExampleId(id)) commit({ ...state, [id]: clean })
  },
  remove(id: string) {
    if (!state[id]) return
    const next = { ...state }
    delete next[id]
    commit(next)
  },
  replace: (next: Record<string, WordExample>) => commit(next),
}

export const useWordExampleMap = () => useSyncExternalStore(wordExamples.subscribe, wordExamples.getSnapshot)
