import { toHiragana } from 'wanakana'
import type { Level, VocabItem } from '../types'

/**
 * "Tạo sổ tay theo chủ đề bằng AI" — phần thuần (không React, không gọi mạng):
 *  - schema JSON gửi AI (structured output),
 *  - đọc dần từng mục trong luồng JSON (hiện dần khi AI đang trả lời),
 *  - kiểm tra từ (cách đọc toàn kana, đủ chữ / nghĩa), lọc trùng,
 *  - đối chiếu với dữ liệu Kotonoha (chữ + cách đọc, kể cả alt / readingAlt).
 */

export type TopicLevel = Level | 'mixed'
export type TopicPos = 'all' | 'noun' | 'verb' | 'adj' | 'phrase'
export type TopicCount = 20 | 30 | 50
export const TOPIC_COUNTS: readonly TopicCount[] = [20, 30, 50]
export const TOPIC_POS: readonly TopicPos[] = ['all', 'noun', 'verb', 'adj', 'phrase']
/** Từ loại AI được phép trả (chỉ dùng trong schema / dữ liệu, không phải chữ giao diện). */
export const WORD_POS = ['noun', 'verb', 'adj', 'phrase', 'other'] as const
export type WordPos = (typeof WORD_POS)[number]

export interface TopicOptions {
  topic: string
  level: TopicLevel
  count: TopicCount
  pos: TopicPos
  examples: boolean
}

/** Một từ AI gợi ý, đã kiểm tra. */
export interface TopicWord {
  word: string
  /** Kana (hiragana / katakana) */
  reading: string
  /** Nghĩa tiếng Việt */
  meaning: string
  hanViet: string
  pos: WordPos
  level?: Level
  example?: { ja: string; vi: string }
}

/** Đánh dấu yêu cầu (provider mock ở bản dev nhận ra để trả danh sách giả cho test). */
export const TOPIC_TAG = 'kotonoha-topic'

const LEVEL_ENUM: Level[] = ['N5', 'N4', 'N3', 'N2', 'N1']

/**
 * Schema structured output. Mọi trường đều bắt buộc (structured output của Claude cần `required` đủ và
 * `additionalProperties: false`); không có thì AI trả chuỗi rỗng.
 */
export const TOPIC_SCHEMA = {
  type: 'object',
  properties: {
    words: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          word: { type: 'string' },
          reading: { type: 'string' },
          meaning: { type: 'string' },
          hanViet: { type: 'string' },
          pos: { type: 'string', enum: [...WORD_POS] },
          level: { type: 'string', enum: [...LEVEL_ENUM] },
          example: {
            type: 'object',
            properties: { ja: { type: 'string' }, vi: { type: 'string' } },
            required: ['ja', 'vi'],
            additionalProperties: false,
          },
        },
        required: ['word', 'reading', 'meaning', 'hanViet', 'pos', 'level', 'example'],
        additionalProperties: false,
      },
    },
  },
  required: ['words'],
  additionalProperties: false,
} as const

/* ───────────── Đọc dần luồng JSON ───────────── */

/**
 * Bộ đọc luồng `{"words":[{…},{…}…]}` (hoặc mảng trần `[…]`, có thể bọc ```json): mỗi lần `push` một mẩu chữ,
 * trả các object đã đóng ngoặc đủ trong mảng. `done` = đã gặp `]` đóng mảng.
 */
export function createItemReader() {
  let buf = ''
  let pos = 0
  let inArray = false
  let depth = 0
  let inString = false
  let escape = false
  let start = -1
  let done = false
  return {
    push(chunk: string): unknown[] {
      buf += chunk
      const out: unknown[] = []
      for (; pos < buf.length && !done; pos++) {
        const c = buf[pos]
        if (!inArray) {
          if (c === '[') {
            inArray = true
            depth = 0
          }
          continue
        }
        if (inString) {
          if (escape) escape = false
          else if (c === '\\') escape = true
          else if (c === '"') inString = false
          continue
        }
        if (c === '"') inString = true
        else if (c === '{' || c === '[') {
          if (depth === 0 && c === '{') start = pos
          depth++
        } else if (c === '}' || c === ']') {
          if (depth === 0 && c === ']') {
            done = true
            break
          }
          depth--
          if (depth === 0 && c === '}' && start >= 0) {
            try {
              out.push(JSON.parse(buf.slice(start, pos + 1)))
            } catch {
              /* mục hỏng: bỏ qua, mục sau vẫn đọc được */
            }
            start = -1
          }
        }
      }
      return out
    },
    get done() {
      return done
    },
    /** Toàn bộ chữ đã nhận là JSON hợp lệ (bỏ rào ```json). */
    validJson(): boolean {
      const text = buf.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
      try {
        JSON.parse(text)
        return true
      } catch {
        return false
      }
    },
  }
}

/* ───────────── Kiểm tra, lọc trùng ───────────── */

const KANA_ONLY = /^[ぁ-ゖァ-ヺー・ゝゞヽヾ]+$/
export const isKanaReading = (s: string) => KANA_ONLY.test(s)
const kanaKey = (s: string) => toHiragana(s.replace(/\s+/g, ''), { passRomaji: true })

/** Khóa lọc trùng: chữ + cách đọc (katakana = hiragana). */
export const wordKey = (w: { word: string; reading: string }) => `${w.word.trim()}|${kanaKey(w.reading)}`

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Kiểm tra một mục AI trả về; sai (thiếu chữ / nghĩa, cách đọc không phải toàn kana) thì null. */
export function checkWord(raw: unknown): TopicWord | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const word = str(o.word, 60)
  // Cách đọc: bỏ khoảng trắng; từ toàn kana mà thiếu cách đọc thì lấy chính nó.
  let reading = str(o.reading, 60).replace(/\s+/g, '')
  if (!reading && isKanaReading(word)) reading = word
  const meaning = str(o.meaning, 300)
  if (!word || !meaning || !isKanaReading(reading)) return null
  const pos = (WORD_POS as readonly string[]).includes(o.pos as string) ? (o.pos as WordPos) : 'other'
  const level = LEVEL_ENUM.includes(o.level as Level) ? (o.level as Level) : undefined
  const exRaw = o.example && typeof o.example === 'object' ? (o.example as Record<string, unknown>) : null
  const ex = exRaw ? { ja: str(exRaw.ja, 300), vi: str(exRaw.vi, 500) } : null
  return {
    word,
    reading,
    meaning,
    hanViet: str(o.hanViet, 60),
    pos,
    ...(level ? { level } : {}),
    ...(ex?.ja && ex.vi ? { example: ex } : {}),
  }
}

/** Thêm từ mới vào danh sách, bỏ từ trùng (chữ + cách đọc) với danh sách hoặc với nhau. */
export function mergeWords<T extends { word: string; reading: string }>(list: readonly T[], incoming: readonly T[]): T[] {
  const seen = new Set(list.map(wordKey))
  const out = [...list]
  for (const w of incoming) {
    const k = wordKey(w)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(w)
  }
  return out
}

/* ───────────── Đối chiếu dữ liệu Kotonoha ───────────── */

export interface VocabSource {
  items: readonly VocabItem[]
  /** Nhãn hiển thị: "N3", "Từ ghép"… */
  label: string
}

export interface VocabMatch {
  item: VocabItem
  label: string
}

export type VocabIndex = Map<string, VocabMatch[]>

/** Chỉ mục chữ (cả cách viết khác `alt`) → mục từ vựng. Nguồn đứng trước được ưu tiên (N5 trước N1…). */
export function buildVocabIndex(sources: readonly VocabSource[]): VocabIndex {
  const index: VocabIndex = new Map()
  for (const s of sources) {
    for (const item of s.items) {
      for (const w of [item.word, ...(item.alt ?? [])]) {
        const list = index.get(w)
        if (list) list.push({ item, label: s.label })
        else index.set(w, [{ item, label: s.label }])
      }
    }
  }
  return index
}

/**
 * Tìm từ AI gợi ý trong dữ liệu: cùng chữ (hoặc alt) VÀ cùng cách đọc (reading / readingAlt, katakana = hiragana).
 * Mục dữ liệu thiếu cách đọc thì chỉ so chữ. Cùng chữ khác cách đọc (同形異音) không tính là có.
 */
export function matchWord(index: VocabIndex, w: { word: string; reading: string }): VocabMatch | null {
  const list = index.get(w.word.trim())
  if (!list) return null
  const r = kanaKey(w.reading)
  return (
    list.find(({ item }) => {
      if (!item.reading) return true
      // Cách đọc trong dữ liệu có thể gộp nhiều cách: "げつ。すい。きん", "あう／あいます".
      const readings = [item.reading, ...(item.readingAlt ?? [])].flatMap((x) => x.split(/[。、,，／/・\s]+/)).filter(Boolean)
      return readings.some((x) => kanaKey(x) === r)
    }) ?? null
  )
}
