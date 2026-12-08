import type { Locale } from '../i18n'
import { MAX_SAVED_EXAMPLES } from './notebooks'
import { isKanaReading, wordKey } from './topicWords'

/**
 * Nhập từ vựng từ văn bản dán / file .txt (thường do AI bất kỳ tạo theo FORMAT_INSTRUCTIONS).
 * Mỗi dòng một mục:
 *  - `chữ | cách đọc | nghĩa | Hán Việt` (3 phần đầu bắt buộc; chấp nhận `|` và `｜`)
 *  - `> câu tiếng Nhật | bản dịch` câu ví dụ của từ ngay trên (dịch tùy chọn)
 *  - `# Tên` tên sổ tay (dòng # đầu tiên)
 * Bỏ qua (không tính lỗi): dòng trống, BOM, dòng ``` và dòng không có `|` (lời dẫn AI viết thêm).
 */

/* i18n-ignore-start */
export const FORMAT_INSTRUCTIONS: { vi: string } & Partial<Record<Locale, string>> = {
  vi: `Hãy xuất danh sách từ vựng tiếng Nhật theo đúng định dạng sau, không thêm giải thích:
- Dòng đầu (tùy chọn): # Tên chủ đề
- Mỗi từ một dòng: chữ | cách đọc (hiragana/katakana) | nghĩa tiếng Việt | âm Hán Việt (bỏ trống nếu không có)
- Câu ví dụ (tùy chọn) đặt ngay dưới từ, bắt đầu bằng ">": > câu tiếng Nhật | bản dịch tiếng Việt
Ví dụ:
# Công việc văn phòng
会議 | かいぎ | cuộc họp | hội nghị
> 明日会議があります。 | Ngày mai có cuộc họp.
締め切り | しめきり | hạn chót`,
  ja: `日本語の単語リストを、説明を付けずに次の形式どおりに出力してください：
- 1行目（任意）：# テーマ名
- 1語につき1行：単語 | 読み方（ひらがな／カタカナ） | ベトナム語の意味 | 漢越音（ない場合は空欄）
- 例文（任意）は単語のすぐ下に「>」で始めて書く：> 日本語の例文 | ベトナム語訳
例：
# Công việc văn phòng
会議 | かいぎ | cuộc họp | hội nghị
> 明日会議があります。 | Ngày mai có cuộc họp.
締め切り | しめきり | hạn chót`,
}
/* i18n-ignore-end */

/** Hướng dẫn theo ngôn ngữ giao diện; ngôn ngữ chưa có bản riêng dùng bản tiếng Việt. */
export const formatInstructions = (locale: Locale) => FORMAT_INSTRUCTIONS[locale] ?? FORMAT_INSTRUCTIONS.vi

/** Tối đa số từ mỗi lần nhập. */
export const MAX_IMPORT = 500

/** Giới hạn độ dài (khớp sanitizeCustomWords / sanitizeExamples). */
export const LIMITS = { word: 60, reading: 60, hanViet: 60, meaning: 300, ja: 300, tr: 500, title: 60 } as const

export type ImportError = 'missing' | 'reading' | 'tooLong' | 'duplicate' | 'limit'

export interface ImportExample {
  ja: string
  tr: string
}

export interface ParsedEntry {
  /** Số dòng trong văn bản (đếm từ 1) */
  line: number
  word: string
  reading: string
  meaning: string
  hanViet: string
  examples: ImportExample[]
  error?: ImportError
}

export interface ParseResult {
  /** Dòng # đầu tiên */
  title?: string
  entries: ParsedEntry[]
  /** Số dòng bị bỏ (lời dẫn, ```, dòng > mồ côi…), không tính là lỗi */
  ignored: number
}

const SEP = /[|｜]/
const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()

export function parseVocabText(text: string): ParseResult {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  const entries: ParsedEntry[] = []
  const seen = new Set<string>()
  let title: string | undefined
  let ignored = 0
  let valid = 0
  let last: ParsedEntry | null = null

  lines.forEach((raw, i) => {
    const line = raw.replace(/^﻿/, '').trim()
    if (!line) return
    if (line.startsWith('```')) {
      ignored++
      return
    }
    if (line.startsWith('#')) {
      const name = clean(line.replace(/^#+/, '')).slice(0, LIMITS.title)
      if (title === undefined && name) title = name
      else ignored++
      last = null
      return
    }
    if (line.startsWith('>') || line.startsWith('＞')) {
      const [ja, ...rest] = line.slice(1).split(SEP)
      const ex = { ja: clean(ja), tr: clean(rest.join(' ')) }
      const target: ParsedEntry | null = last
      if (!target || target.error || !ex.ja) {
        ignored++
        return
      }
      if (ex.ja.length > LIMITS.ja || ex.tr.length > LIMITS.tr) {
        // Câu ví dụ quá dài: cả mục thành lỗi (mục vừa được tính hợp lệ, chưa có mục nào sau nó).
        target.error = 'tooLong'
        seen.delete(wordKey(target))
        valid--
      } else if (target.examples.length < MAX_SAVED_EXAMPLES && !target.examples.some((x) => x.ja === ex.ja)) target.examples.push(ex)
      return
    }
    if (!SEP.test(line)) {
      ignored++
      last = null
      return
    }
    const parts = line.split(SEP).map(clean)
    const word = parts[0] ?? ''
    let reading = (parts[1] ?? '').replace(/\s+/g, '')
    if (!reading && word && isKanaReading(word)) reading = word
    const meaning = parts[2] ?? ''
    const hanViet = parts[3] ?? ''
    const entry: ParsedEntry = { line: i + 1, word, reading, meaning, hanViet, examples: [] }
    if (!word || !reading || !meaning) entry.error = 'missing'
    else if (!isKanaReading(reading)) entry.error = 'reading'
    else if (word.length > LIMITS.word || reading.length > LIMITS.reading || meaning.length > LIMITS.meaning || hanViet.length > LIMITS.hanViet)
      entry.error = 'tooLong'
    else if (seen.has(wordKey(entry))) entry.error = 'duplicate'
    else if (valid >= MAX_IMPORT) entry.error = 'limit'
    if (!entry.error) {
      seen.add(wordKey(entry))
      valid++
    }
    entries.push(entry)
    last = entry
  })

  return { ...(title ? { title } : {}), entries, ignored }
}
