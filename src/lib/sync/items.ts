import type { SrsCard } from '../../types'
import { hash8, sanitizeAiWords, type AiWordItem } from '../aiWords'
import { toCard } from '../backup'
import { sanitizeCustomWords, type CustomWord } from '../customVocab'
import { dayKey } from '../day'
import { isKanaStat, type KanaStat } from '../kanaProgress'
import { LESSON_SIZES, type LessonSize } from '../lessons'
import { sanitizeState, type Notebook, type NotebookItem, type NotebookState } from '../notebooks'
import { mergeLogs, pack, sanitizeLog, unpack, type ReviewEntry } from '../reviewLog'
import { sanitizeSrsSettings, type SrsSettings } from '../srsSettings'
import type { CheckedMap } from '../grammarChecked'
import { isExampleId, sanitizeWordExample, type WordExample } from '../wordExamples'

/**
 * Chia dữ liệu học thành MỤC (key) để đồng bộ phần thay đổi (thuần, không đụng store):
 *   srs:<id> thẻ FSRS · log:<yyyy-mm-dd>[~n] lịch sử ôn theo ngày học (4:00) · nb:<id> một sổ tay (kèm mục, thứ tự)
 *   cw:<id> "Từ của tôi" · aw:<id> từ Hỏi AI gợi ý · gc:<id> mẫu ngữ pháp đã kiểm tra · kana:<id> mức thuộc kana
 *   wx:<id> câu ví dụ của từ (kho wordExamples) · set:srs cài đặt ôn tập · set:study cỡ bài.
 * KHÔNG đồng bộ: API key AI, cài đặt AI (kể cả ngôn ngữ giải thích), lịch sử chat, ngôn ngữ giao diện, sáng / tối,
 * tùy chọn phiếu luyện viết, mã đồng bộ (mỗi máy giữ riêng).
 */
export interface LearningSnapshot {
  cards: Record<string, SrsCard>
  log: readonly ReviewEntry[]
  notebooks: NotebookState
  custom: Record<string, CustomWord>
  ai: Record<string, AiWordItem>
  checked: CheckedMap
  kana: Record<string, KanaStat>
  srsSettings: SrsSettings
  lessonSize: LessonSize
  examples: Record<string, WordExample>
}

export type Domain = 'srs' | 'log' | 'nb' | 'cw' | 'aw' | 'gc' | 'kana' | 'wx' | 'set'
export const DOMAINS: readonly Domain[] = ['srs', 'log', 'nb', 'cw', 'aw', 'gc', 'kana', 'wx', 'set']

export const domainOf = (key: string): Domain | null => {
  const d = key.slice(0, key.indexOf(':')) as Domain
  return DOMAINS.includes(d) ? d : null
}

/** Mục lịch sử ôn: tối đa chừng này lượt mỗi mục (một ngày ôn nhiều thì tách log:<ngày>~1, ~2… để mỗi mục < 64 KB). */
export const LOG_CHUNK = 800

export interface NotebookValue {
  book: Notebook
  items: NotebookItem[]
  /** Vị trí trong danh sách sổ */
  pos: number
}

/** Lịch sử ôn theo ngày học: { ids, rows } như PackedLog. */
export interface LogValue {
  ids: string[]
  rows: number[]
}

function collectLog(entries: readonly ReviewEntry[]): Map<string, LogValue> {
  const byDay = new Map<string, ReviewEntry[]>()
  for (const e of entries) {
    const k = dayKey(e.at)
    let list = byDay.get(k)
    if (!list) byDay.set(k, (list = []))
    list.push(e)
  }
  const out = new Map<string, LogValue>()
  for (const [day, list] of byDay) {
    for (let i = 0, n = 0; i < list.length; i += LOG_CHUNK, n++) {
      const p = pack(list.slice(i, i + LOG_CHUNK))
      out.set(n ? `log:${day}~${n}` : `log:${day}`, { ids: p.ids, rows: p.rows })
    }
  }
  return out
}

/** Mọi mục của một domain trong snapshot. */
export function collectDomain(d: Domain, s: LearningSnapshot): Map<string, unknown> {
  const m = new Map<string, unknown>()
  switch (d) {
    case 'srs':
      for (const [id, c] of Object.entries(s.cards)) m.set(`srs:${id}`, c)
      return m
    case 'log':
      return collectLog(s.log)
    case 'nb':
      s.notebooks.books.forEach((book, pos) => m.set(`nb:${book.id}`, { book, items: s.notebooks.items[book.id] ?? [], pos } satisfies NotebookValue))
      return m
    case 'cw':
      for (const [id, w] of Object.entries(s.custom)) m.set(`cw:${id}`, w)
      return m
    case 'aw':
      for (const [id, w] of Object.entries(s.ai)) m.set(`aw:${id}`, w)
      return m
    case 'gc':
      for (const [id, at] of Object.entries(s.checked)) m.set(`gc:${id}`, at)
      return m
    case 'kana':
      for (const [id, st] of Object.entries(s.kana)) m.set(`kana:${id}`, st)
      return m
    case 'wx':
      for (const [id, ex] of Object.entries(s.examples)) m.set(`wx:${id}`, ex)
      return m
    case 'set':
      m.set('set:srs', s.srsSettings)
      m.set('set:study', { lessonSize: s.lessonSize })
      return m
  }
}

export function collectAll(s: LearningSnapshot): Map<string, unknown> {
  const m = new Map<string, unknown>()
  for (const d of DOMAINS) for (const [k, v] of collectDomain(d, s)) m.set(k, v)
  return m
}

/** Băm nội dung một mục (so với lần trước để biết mục nào đổi). Object giống nhau → cache theo tham chiếu. */
const hashCache = new WeakMap<object, string>()
export function hashValue(v: unknown): string {
  if (v && typeof v === 'object') {
    const hit = hashCache.get(v)
    if (hit) return hit
    const h = hash8(JSON.stringify(v)) + JSON.stringify(v).length.toString(36)
    hashCache.set(v, h)
    return h
  }
  return hash8(JSON.stringify(v))
}

/** Kiểm tra giá trị tải về theo domain; hỏng → null (bỏ qua mục, không làm hỏng dữ liệu đang có). */
export function sanitizeValue(key: string, v: unknown): unknown {
  const d = domainOf(key)
  const id = key.slice(key.indexOf(':') + 1)
  switch (d) {
    case 'srs':
      return toCard(id, v)
    case 'log': {
      const r = v as Partial<LogValue> | null
      const p = r && sanitizeLog({ v: 1, ids: r.ids, rows: r.rows })
      return p ? { ids: p.ids, rows: p.rows } : null
    }
    case 'nb': {
      const r = v as Partial<NotebookValue> | null
      if (!r || !r.book || r.book.id !== id || typeof r.pos !== 'number') return null
      const st = sanitizeState({ books: [r.book], items: { [id]: r.items } })
      return st ? { book: st.books[0], items: st.items[id], pos: r.pos } : null
    }
    case 'cw':
      return sanitizeCustomWords({ [id]: v })?.[id] ?? null
    case 'aw':
      return sanitizeAiWords({ [id]: v })?.[id] ?? null
    case 'gc':
      return /^gn\d-[0-9a-f]{8}$/.test(id) && typeof v === 'number' && Number.isFinite(v) ? v : null
    case 'kana':
      return isKanaStat(v) ? { right: v.right, wrong: v.wrong, streak: v.streak, last: v.last } : null
    case 'wx':
      return isExampleId(id) ? sanitizeWordExample(v) : null
    case 'set':
      if (id === 'srs') return v && typeof v === 'object' ? sanitizeSrsSettings(v) : null
      if (id === 'study') {
        const size = (v as { lessonSize?: unknown } | null)?.lessonSize
        return (LESSON_SIZES as readonly unknown[]).includes(size) ? { lessonSize: size } : null
      }
      return null
    default:
      return null
  }
}

/** Mục tải về đã giải mã và kiểm tra. */
export interface Incoming {
  key: string
  /** updatedAt (ms UTC) của máy đã sửa */
  u: number
  deleted: boolean
  value?: unknown
}

export type Decision = { take: true; value?: unknown } | { take: false }

/**
 * Quyết định áp dụng một mục tải về so với bản trên máy (`localU` = updatedAt của bản máy, undefined nếu máy chưa có):
 *  - log: luôn gộp (hợp không trùng), không bao giờ xóa;
 *  - srs: giữ thẻ có last_review mới hơn; bằng nhau thì theo updatedAt;
 *  - còn lại: updatedAt mới hơn thắng (bản máy mới hơn — vd. đang chờ gửi — thì giữ bản máy);
 *  - tombstone: xóa trừ khi bản máy mới hơn.
 */
export function decide(inc: Incoming, local: unknown, localU: number | undefined): Decision {
  const d = domainOf(inc.key)
  if (d === 'log') {
    if (inc.deleted || !inc.value) return { take: false }
    const a = local as LogValue | undefined
    const b = inc.value as LogValue
    const merged = a ? mergeLogs({ v: 1, ...a }, { v: 1, ...b }) : { v: 1 as const, ...b }
    return { take: true, value: { ids: merged.ids, rows: merged.rows } }
  }
  const localNewer = localU !== undefined && local !== undefined && localU > inc.u
  if (inc.deleted) return localNewer ? { take: false } : { take: true }
  if (d === 'srs' && local) {
    const mine = local as SrsCard
    const theirs = inc.value as SrsCard
    if (mine.last_review !== theirs.last_review) return mine.last_review > theirs.last_review ? { take: false } : { take: true, value: theirs }
  }
  return localNewer ? { take: false } : { take: true, value: inc.value }
}

/** Thay đổi đã quyết định: value undefined = xóa. */
export type Change = { key: string; value?: unknown }

/**
 * Áp dụng các thay đổi vào snapshot; trả về CHỈ những phần đã đổi (để gọi replace() đúng store).
 * Lịch sử ôn: mục log là toàn bộ lượt ôn của ngày đó (đã gộp) → hợp vào lịch sử máy.
 */
export function applyChanges(s: LearningSnapshot, changes: readonly Change[]): Partial<LearningSnapshot> {
  const out: Partial<LearningSnapshot> = {}
  const by = new Map<Domain, Change[]>()
  for (const c of changes) {
    const d = domainOf(c.key)
    if (!d) continue
    let list = by.get(d)
    if (!list) by.set(d, (list = []))
    list.push(c)
  }
  const idOf = (k: string) => k.slice(k.indexOf(':') + 1)
  const mapApply = <T>(base: Record<string, T>, list: Change[]) => {
    const next = { ...base }
    for (const c of list) {
      if (c.value === undefined) delete next[idOf(c.key)]
      else next[idOf(c.key)] = c.value as T
    }
    return next
  }
  for (const [d, list] of by) {
    switch (d) {
      case 'srs':
        out.cards = mapApply(s.cards, list)
        break
      case 'cw':
        out.custom = mapApply(s.custom, list)
        break
      case 'aw':
        out.ai = mapApply(s.ai, list)
        break
      case 'gc':
        out.checked = mapApply(s.checked, list)
        break
      case 'kana':
        out.kana = mapApply(s.kana, list)
        break
      case 'wx':
        out.examples = mapApply(s.examples, list)
        break
      case 'log': {
        let packed = pack(s.log)
        for (const c of list) if (c.value) packed = mergeLogs(packed, { v: 1, ...(c.value as LogValue) })
        out.log = unpack(packed)
        break
      }
      case 'nb': {
        const pos = new Map<string, number>(s.notebooks.books.map((b, i) => [b.id, i]))
        const books = new Map(s.notebooks.books.map((b) => [b.id, b]))
        const items = { ...s.notebooks.items }
        const fresh = new Set<string>()
        for (const c of list) {
          const id = idOf(c.key)
          if (c.value === undefined) {
            books.delete(id)
            delete items[id]
            pos.delete(id)
          } else {
            const v = c.value as NotebookValue
            books.set(id, v.book)
            items[id] = v.items
            pos.set(id, v.pos)
            fresh.add(id)
          }
        }
        // Trùng vị trí: sổ vừa nhận về (vị trí do máy sửa sau đặt) đứng trước.
        const order = [...books.values()].sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0) || Number(fresh.has(b.id)) - Number(fresh.has(a.id)))
        out.notebooks = { books: order, items, lastUsed: s.notebooks.lastUsed && books.has(s.notebooks.lastUsed) ? s.notebooks.lastUsed : undefined }
        break
      }
      case 'set':
        for (const c of list) {
          if (c.value === undefined) continue
          if (c.key === 'set:srs') out.srsSettings = c.value as SrsSettings
          if (c.key === 'set:study') out.lessonSize = (c.value as { lessonSize: LessonSize }).lessonSize
        }
        break
    }
  }
  return out
}
