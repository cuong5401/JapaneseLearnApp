import { useSyncExternalStore } from 'react'
import { readJSON, writeJSON } from './storage'
import { t } from '../i18n'

/**
 * Sổ tay: người học lưu mục khó (từ, chữ Hán, bộ thủ, mẫu ngữ pháp…) vào một hoặc nhiều sổ.
 * Chỉ lưu id mục (`ref`), không chép dữ liệu; dữ liệu tra lại bằng useEntries khi mở sổ.
 * Các hàm biến đổi là hàm thuần (trả state mới) để test được; store bên dưới lo lưu localStorage.
 */

export interface Notebook {
  id: string
  name: string
  /** Khóa màu trong NOTEBOOK_COLORS */
  color: NotebookColor
  createdAt: number
  updatedAt: number
}

/** Câu ví dụ lưu kèm một từ trong sổ tay (Tatoeba, AI tạo hoặc người dùng tự nhập). */
export interface SavedExample {
  ja: string
  /** Câu dịch (tiếng Việt, hoặc tiếng Anh nếu chưa có; câu tự nhập có thể rỗng) */
  tr: string
  src: 'tatoeba' | 'ai' | 'import'
  /** Id câu Tatoeba (để ghi nguồn / mở câu gốc) */
  tid?: number
}

/** Mỗi từ giữ tối đa chừng này câu ví dụ. */
export const MAX_SAVED_EXAMPLES = 5

export interface NotebookItem {
  ref: string
  addedAt: number
  /** Câu ví dụ người dùng lưu kèm từ này */
  examples?: SavedExample[]
}

export interface NotebookState {
  /** Thứ tự trong mảng là thứ tự hiển thị */
  books: Notebook[]
  items: Record<string, NotebookItem[]>
  /** Sổ dùng gần nhất (lưu nhanh khi nhấn giữ nút đánh dấu) */
  lastUsed?: string
}

/** Bảng màu có sẵn; giá trị thật là biến CSS --nb-* (đổi theo theme) trong index.css. */
export const NOTEBOOK_COLORS = ['kihada', 'beni', 'ai', 'matsu', 'fuji', 'sakura', 'sora', 'sumi'] as const
export type NotebookColor = (typeof NOTEBOOK_COLORS)[number]

export const COLOR_LABEL: Record<NotebookColor, string> = {
  get kihada() {
    return t('notebooks.vangHoangBa')
  },
  get beni() {
    return t('notebooks.doSon')
  },
  get ai() {
    return t('notebooks.cham')
  },
  get matsu() {
    return t('notebooks.xanhTung')
  },
  get fuji() {
    return t('notebooks.timHoaTuDang')
  },
  get sakura() {
    return t('notebooks.hongAnhDao')
  },
  get sora() {
    return t('notebooks.xanhTroi')
  },
  get sumi() {
    return t('notebooks.muc2')
  },
}

export const DEFAULT_BOOK_ID = 'default'

export function initialState(now = 0): NotebookState {
  return {
    books: [{ id: DEFAULT_BOOK_ID, name: t('notebooks.tuKho'), color: 'kihada', createdAt: now, updatedAt: now }],
    items: { [DEFAULT_BOOK_ID]: [] },
  }
}

const touch = (s: NotebookState, id: string, now: number): Notebook[] =>
  s.books.map((b) => (b.id === id ? { ...b, updatedAt: now } : b))

export function createBook(s: NotebookState, name: string, color: NotebookColor, id: string, now: number): NotebookState {
  const clean = name.trim().slice(0, 60) || t('notebooks.soTayMoi')
  return {
    ...s,
    books: [...s.books, { id, name: clean, color, createdAt: now, updatedAt: now }],
    items: { ...s.items, [id]: [] },
  }
}

export function renameBook(s: NotebookState, id: string, name: string, now: number): NotebookState {
  const clean = name.trim().slice(0, 60)
  if (!clean) return s
  return { ...s, books: s.books.map((b) => (b.id === id ? { ...b, name: clean, updatedAt: now } : b)) }
}

export function recolorBook(s: NotebookState, id: string, color: NotebookColor, now: number): NotebookState {
  return { ...s, books: s.books.map((b) => (b.id === id ? { ...b, color, updatedAt: now } : b)) }
}

/** Xóa sổ (không xóa được sổ cuối cùng). */
export function deleteBook(s: NotebookState, id: string): NotebookState {
  if (s.books.length <= 1 || !s.books.some((b) => b.id === id)) return s
  const items = { ...s.items }
  delete items[id]
  return { books: s.books.filter((b) => b.id !== id), items, lastUsed: s.lastUsed === id ? undefined : s.lastUsed }
}

/** Đổi chỗ sổ lên (-1) hoặc xuống (+1). */
export function moveBook(s: NotebookState, id: string, delta: -1 | 1): NotebookState {
  const i = s.books.findIndex((b) => b.id === id)
  const j = i + delta
  if (i === -1 || j < 0 || j >= s.books.length) return s
  const books = [...s.books]
  ;[books[i], books[j]] = [books[j], books[i]]
  return { ...s, books }
}

export const hasItem = (s: NotebookState, bookId: string, ref: string) => (s.items[bookId] ?? []).some((it) => it.ref === ref)

const sameExample = (a: SavedExample, b: SavedExample) => a.ja === b.ja

/** Gắn câu ví dụ vào từ trong sổ (thêm từ vào sổ nếu chưa có). Trùng câu thì giữ nguyên; tối đa MAX_SAVED_EXAMPLES. */
export function addExample(s: NotebookState, bookId: string, ref: string, ex: SavedExample, now: number): NotebookState {
  const withItem = addItem(s, bookId, ref, now)
  const list = withItem.items[bookId] ?? []
  return {
    ...withItem,
    items: {
      ...withItem.items,
      [bookId]: list.map((it) => {
        if (it.ref !== ref || it.examples?.some((x) => sameExample(x, ex))) return it
        return { ...it, examples: [...(it.examples ?? []), ex].slice(-MAX_SAVED_EXAMPLES) }
      }),
    },
  }
}

function sanitizeExamples(v: unknown): SavedExample[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: SavedExample[] = []
  for (const e of v) {
    if (!e || typeof e.ja !== 'string' || !e.ja.trim() || typeof e.tr !== 'string') continue
    out.push({ ja: e.ja.slice(0, 300), tr: e.tr.slice(0, 500), src: e.src === 'ai' || e.src === 'import' ? e.src : 'tatoeba', ...(Number.isInteger(e.tid) ? { tid: e.tid } : {}) })
  }
  return out.length ? out.slice(-MAX_SAVED_EXAMPLES) : undefined
}

export function addItem(s: NotebookState, bookId: string, ref: string, now: number): NotebookState {
  if (!s.books.some((b) => b.id === bookId) || hasItem(s, bookId, ref)) return { ...s, lastUsed: bookId }
  return {
    books: touch(s, bookId, now),
    items: { ...s.items, [bookId]: [...(s.items[bookId] ?? []), { ref, addedAt: now }] },
    lastUsed: bookId,
  }
}

/** Thêm nhiều mục một lần (bỏ mục đã có); trả state mới và số mục thêm được. */
export function addItems(s: NotebookState, bookId: string, refs: readonly string[], now: number): { state: NotebookState; added: number } {
  if (!s.books.some((b) => b.id === bookId)) return { state: s, added: 0 }
  const have = new Set((s.items[bookId] ?? []).map((it) => it.ref))
  const fresh = [...new Set(refs)].filter((r) => !have.has(r))
  if (!fresh.length) return { state: { ...s, lastUsed: bookId }, added: 0 }
  return {
    state: {
      books: touch(s, bookId, now),
      items: { ...s.items, [bookId]: [...(s.items[bookId] ?? []), ...fresh.map((ref) => ({ ref, addedAt: now }))] },
      lastUsed: bookId,
    },
    added: fresh.length,
  }
}

/**
 * Thêm nhiều mục kèm câu ví dụ (Nhập từ vựng): bỏ mục đã có trong sổ (giữ nguyên, không gắn thêm câu).
 * Trả state mới và id các mục đã thêm.
 */
export function addEntries(
  s: NotebookState,
  bookId: string,
  entries: readonly { ref: string; examples?: readonly SavedExample[] }[],
  now: number,
): { state: NotebookState; added: string[] } {
  if (!s.books.some((b) => b.id === bookId)) return { state: s, added: [] }
  const have = new Set((s.items[bookId] ?? []).map((it) => it.ref))
  const fresh: NotebookItem[] = []
  for (const e of entries) {
    if (have.has(e.ref)) continue
    have.add(e.ref)
    const examples = sanitizeExamples(e.examples)
    fresh.push({ ref: e.ref, addedAt: now, ...(examples ? { examples } : {}) })
  }
  if (!fresh.length) return { state: { ...s, lastUsed: bookId }, added: [] }
  return {
    state: { books: touch(s, bookId, now), items: { ...s.items, [bookId]: [...(s.items[bookId] ?? []), ...fresh] }, lastUsed: bookId },
    added: fresh.map((it) => it.ref),
  }
}

/** Gỡ một mục khỏi mọi sổ (vd. xóa từ trong "Từ của tôi"). */
export function removeEverywhere(s: NotebookState, ref: string, now: number): NotebookState {
  return s.books.reduce((acc, b) => removeItem(acc, b.id, ref, now), s)
}

export function removeItem(s: NotebookState, bookId: string, ref: string, now: number): NotebookState {
  if (!hasItem(s, bookId, ref)) return s
  return { ...s, books: touch(s, bookId, now), items: { ...s.items, [bookId]: s.items[bookId].filter((it) => it.ref !== ref) } }
}

export function toggleItem(s: NotebookState, bookId: string, ref: string, now: number): NotebookState {
  return hasItem(s, bookId, ref) ? removeItem(s, bookId, ref, now) : addItem(s, bookId, ref, now)
}

export const booksContaining = (s: NotebookState, ref: string) => s.books.filter((b) => hasItem(s, b.id, ref))
export const isSaved = (s: NotebookState, ref: string) => s.books.some((b) => hasItem(s, b.id, ref))
export const itemCount = (s: NotebookState, bookId: string) => s.items[bookId]?.length ?? 0

/** Sổ cho lưu nhanh: sổ dùng gần nhất nếu còn, không thì sổ đầu tiên. */
export function quickSaveTarget(s: NotebookState): Notebook {
  return s.books.find((b) => b.id === s.lastUsed) ?? s.books[0]
}

/* ───────────── Xuất / nhập ───────────── */

const isColor = (v: unknown): v is NotebookColor => typeof v === 'string' && (NOTEBOOK_COLORS as readonly string[]).includes(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Đọc dữ liệu sổ tay từ file nhập; bỏ phần hỏng. Trả null nếu không dùng được. */
export function sanitizeState(v: unknown): NotebookState | null {
  if (!v || typeof v !== 'object') return null
  const raw = v as Partial<NotebookState>
  if (!Array.isArray(raw.books)) return null
  const books: Notebook[] = []
  for (const b of raw.books) {
    if (!b || typeof b.id !== 'string' || typeof b.name !== 'string' || books.some((x) => x.id === b.id)) continue
    books.push({
      id: b.id,
      name: b.name.slice(0, 60) || t('common.soTay'),
      color: isColor(b.color) ? b.color : 'ai',
      createdAt: isNum(b.createdAt) ? b.createdAt : 0,
      updatedAt: isNum(b.updatedAt) ? b.updatedAt : 0,
    })
  }
  if (books.length === 0) return null
  const items: Record<string, NotebookItem[]> = {}
  for (const b of books) {
    const list = Array.isArray(raw.items?.[b.id]) ? raw.items![b.id] : []
    const seen = new Set<string>()
    items[b.id] = list.filter((it) => {
      if (!it || typeof it.ref !== 'string' || seen.has(it.ref)) return false
      seen.add(it.ref)
      return true
    }).map((it) => {
      const examples = sanitizeExamples((it as NotebookItem).examples)
      return { ref: it.ref, addedAt: isNum(it.addedAt) ? it.addedAt : 0, ...(examples ? { examples } : {}) }
    })
  }
  return { books, items, lastUsed: typeof raw.lastUsed === 'string' ? raw.lastUsed : undefined }
}

/**
 * Gộp sổ tay nhập vào: sổ trùng id thì hợp các mục (giữ ngày thêm sớm hơn) và lấy tên/màu của bản sửa sau;
 * sổ mới thì thêm vào cuối. Không xóa gì ở máy này.
 */
export function mergeNotebooks(current: NotebookState, incoming: NotebookState) {
  const books = [...current.books]
  const items = { ...current.items }
  let addedBooks = 0
  let addedItems = 0
  for (const b of incoming.books) {
    const i = books.findIndex((x) => x.id === b.id)
    if (i === -1) {
      books.push(b)
      items[b.id] = [...(incoming.items[b.id] ?? [])]
      addedBooks++
      addedItems += items[b.id].length
      continue
    }
    if (b.updatedAt > books[i].updatedAt) books[i] = { ...books[i], name: b.name, color: b.color, updatedAt: b.updatedAt }
    const mine = new Map((items[b.id] ?? []).map((it) => [it.ref, it]))
    for (const it of incoming.items[b.id] ?? []) {
      const have = mine.get(it.ref)
      if (!have) {
        mine.set(it.ref, it)
        addedItems++
      } else {
        // Hợp câu ví dụ của hai bên (không trùng câu), giữ ngày thêm sớm hơn.
        const examples = [...(have.examples ?? [])]
        for (const ex of it.examples ?? []) if (!examples.some((x) => sameExample(x, ex))) examples.push(ex)
        const base = it.addedAt < have.addedAt ? it : have
        mine.set(it.ref, examples.length ? { ...base, examples: examples.slice(-MAX_SAVED_EXAMPLES) } : base)
      }
    }
    items[b.id] = [...mine.values()].sort((a, c) => a.addedAt - c.addedAt)
  }
  return { state: { books, items, lastUsed: current.lastUsed }, addedBooks, addedItems }
}

/* ───────────── Store ───────────── */

/*
 * Đọc lười (lần đầu dùng): sổ mặc định lấy tên theo ngôn ngữ giao diện, nên phải tạo SAU khi từ điển đã nạp
 * (module này nạp trước khi main.tsx chờ initLocale()).
 */
let loaded: NotebookState | null = null
function cur(): NotebookState {
  if (loaded) return loaded
  const saved = sanitizeState(readJSON<unknown>('notebooks', null))
  if (saved) return (loaded = saved)
  // Lưu ngay sổ mặc định vừa tạo: mỗi lần mở app không sinh lại sổ với thời gian mới (đồng bộ coi là "đã sửa").
  loaded = initialState(Date.now())
  writeJSON('notebooks', loaded)
  return loaded
}
const listeners = new Set<() => void>()
const addedListeners = new Set<(refs: string[]) => void>()

/** Ref có trong `next` mà chưa có ở `prev` (mục vừa thêm vào một sổ bất kỳ, không lặp). */
export function addedRefs(prev: NotebookState, next: NotebookState): string[] {
  const had = new Set(Object.values(prev.items).flatMap((list) => list.map((it) => it.ref)))
  const out = new Set<string>()
  for (const list of Object.values(next.items)) for (const it of list) if (!had.has(it.ref)) out.add(it.ref)
  return [...out]
}

/**
 * Ghi state. `local` = thay đổi do người dùng trên máy này (thêm từ…): báo `onItemsAdded` cho mục mới.
 * `replace` (đồng bộ, nhập file) không báo: dữ liệu đó đã kèm câu ví dụ của máy kia.
 */
function commit(next: NotebookState, local = true) {
  if (next === loaded) return
  const prev = loaded
  loaded = next
  writeJSON('notebooks', next)
  listeners.forEach((l) => l())
  if (local && prev && addedListeners.size) {
    const refs = addedRefs(prev, next)
    if (refs.length) addedListeners.forEach((l) => l(refs))
  }
}

const newId = () => `nb-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export const notebooks = {
  subscribe(l: () => void) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
  getSnapshot: () => cur(),
  create(name: string, color: NotebookColor): string {
    const id = newId()
    commit(createBook(cur(), name, color, id, Date.now()))
    return id
  },
  rename: (id: string, name: string) => commit(renameBook(cur(), id, name, Date.now())),
  recolor: (id: string, color: NotebookColor) => commit(recolorBook(cur(), id, color, Date.now())),
  remove: (id: string) => commit(deleteBook(cur(), id)),
  move: (id: string, delta: -1 | 1) => commit(moveBook(cur(), id, delta)),
  add: (bookId: string, ref: string) => commit(addItem(cur(), bookId, ref, Date.now())),
  removeItem: (bookId: string, ref: string) => commit(removeItem(cur(), bookId, ref, Date.now())),
  /** Thêm nhiều mục vào một sổ; trả số mục mới. */
  addMany(bookId: string, refs: readonly string[]): number {
    const r = addItems(cur(), bookId, refs, Date.now())
    commit(r.state)
    return r.added
  },
  /** Thêm nhiều mục kèm câu ví dụ; trả id các mục mới. */
  addEntries(bookId: string, entries: readonly { ref: string; examples?: readonly SavedExample[] }[]): string[] {
    const r = addEntries(cur(), bookId, entries, Date.now())
    commit(r.state)
    return r.added
  },
  removeEverywhere: (ref: string) => commit(removeEverywhere(cur(), ref, Date.now())),
  toggle: (bookId: string, ref: string) => commit(toggleItem(cur(), bookId, ref, Date.now())),
  /** Lưu nhanh vào sổ dùng gần nhất; trả về sổ đã lưu. */
  quickSave(ref: string): Notebook {
    const target = quickSaveTarget(cur())
    commit(addItem(cur(), target.id, ref, Date.now()))
    return target
  },
  /** Lưu câu ví dụ kèm từ vào sổ dùng gần nhất; trả sổ đã lưu. */
  saveExample(ref: string, ex: SavedExample): Notebook {
    const target = quickSaveTarget(cur())
    commit(addExample(cur(), target.id, ref, ex, Date.now()))
    return target
  },
  replace: (next: NotebookState) => commit(next, false),
  /** Báo khi người dùng thêm mục vào sổ (mọi cách: đánh dấu, lưu nhanh, sổ AI, nhập văn bản…). */
  onItemsAdded(l: (refs: string[]) => void) {
    addedListeners.add(l)
    return () => {
      addedListeners.delete(l)
    }
  },
}

export function useNotebooks(): NotebookState {
  return useSyncExternalStore(notebooks.subscribe, notebooks.getSnapshot)
}
