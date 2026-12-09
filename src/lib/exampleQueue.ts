import type { VocabItem } from '../types'
import { dayKey } from './day'
import { isFresh, type CacheEntry, type ExampleStore } from './examples/cache'
import { rankExamples, searchTerms, type Candidate, type ExampleItem, type SearchTerms } from './examples/tatoeba'
import { BATCH, QuotaError, type ToTranslate } from './examples/translate'
import type { WordExample } from './wordExamples'

/**
 * Hàng đợi tìm câu ví dụ cho từ chưa có ví dụ (dùng chung mọi nơi: thêm từ vào sổ tay, phiên flashcard / ôn tập, mở sổ).
 *  - Bỏ từ đã có ví dụ (dữ liệu / sổ tay / kho wordExamples), đang chờ, hoặc "không tìm thấy" chưa quá 30 ngày (cache IndexedDB).
 *  - Tối đa 2 việc cùng lúc, chỉ khi có mạng (có mạng lại thì chạy tiếp); lỗi im lặng, thử lại sau 10 phút, quá 5 lần thì bỏ.
 *  - Hàng đợi lưu ở localStorage `jla:example-queue` (không vào Xuất tiến độ, không đồng bộ) → đóng app vẫn làm tiếp.
 *  - Câu chỉ có tiếng Anh: dịch bằng Gemini (theo lô) → MyMemory → giữ EN, hôm sau / khi có key thì thử lại.
 * Logic thuần với phụ thuộc tiêm vào (`QueueDeps`) để test; bản chạy trong app ở `exampleQueueLive.ts`.
 */
export const CONCURRENCY = 2
export const RETRY_MS = 10 * 60_000
export const MAX_TRIES = 5

export interface QueueItem {
  id: string
  tries: number
  retryAt?: number
}

export interface QueueState {
  items: QueueItem[]
  /** Đã thử dịch câu của từ: "yyyy-mm-dd|gm" (g = Gemini, m = MyMemory) */
  tried: Record<string, string>
}

export interface QueueDeps {
  now(): number
  online(): boolean
  isVocab(id: string): boolean
  resolve(id: string): Promise<VocabItem | null>
  /** Từ đã có ví dụ từ dữ liệu / sổ tay / kho (không cần tìm) */
  hasExample(item: VocabItem): boolean
  cache: ExampleStore
  fetchExamples(t: SearchTerms): Promise<{ items: Candidate[]; next: string | null }>
  stored(): Record<string, WordExample>
  save(id: string, ex: WordExample): void
  geminiAvailable(): boolean
  translateAi(list: readonly ToTranslate[]): Promise<string[]>
  translateMyMemory(ja: string): Promise<string>
  load(): QueueState | null
  persist(s: QueueState): void
  /** Hẹn chạy lại (mặc định setTimeout) */
  schedule?(fn: () => void, ms: number): void
}

const exampleFrom = (it: ExampleItem, now: number): WordExample =>
  it.vi
    ? { ja: it.ja, tr: it.vi, trLang: 'vi', trBy: it.viByAi ? 'gemini' : 'source', src: it.src === 'ai' ? 'ai' : 'tatoeba', ...(it.tid ? { tid: it.tid } : {}), at: now }
    : { ja: it.ja, tr: it.en ?? '', trLang: 'en', src: it.src === 'ai' ? 'ai' : 'tatoeba', ...(it.tid ? { tid: it.tid } : {}), at: now }

export function createExampleQueue(deps: QueueDeps) {
  const loaded = deps.load()
  const state: QueueState = { items: loaded?.items ?? [], tried: loaded?.tried ?? {} }
  const inflight = new Set<string>()
  let translating: Promise<void> | null = null
  let timer = false
  const idleWaiters: (() => void)[] = []
  const schedule = deps.schedule ?? ((fn, ms) => void setTimeout(fn, ms))

  const save = () => deps.persist({ items: state.items, tried: state.tried })
  const drop = (id: string) => {
    state.items = state.items.filter((x) => x.id !== id)
    save()
  }

  function settleIdle() {
    if (inflight.size || translating) return
    if (state.items.some((x) => !x.retryAt || x.retryAt <= deps.now()) && deps.online()) return
    idleWaiters.splice(0).forEach((r) => r())
  }

  async function process(q: QueueItem) {
    const id = q.id
    try {
      const item = await deps.resolve(id)
      if (!item || deps.hasExample(item)) return drop(id)
      const now = deps.now()
      const cached = await deps.cache.get(id)
      let items: ExampleItem[]
      if (isFresh(cached, now)) items = cached.items
      else {
        const terms = searchTerms(item.word, item.alt)
        const r = await deps.fetchExamples(terms)
        items = rankExamples(r.items, terms)
        const entry: CacheEntry = { id, at: now, items, next: r.next, src: 'tatoeba' }
        await deps.cache.put(entry).catch(() => {})
      }
      // Không có câu nào: mục rỗng trong cache = "không tìm thấy", 30 ngày sau mới thử lại.
      if (items.length && !deps.stored()[id] && !deps.hasExample(item)) deps.save(id, exampleFrom(items[0], deps.now()))
      drop(id)
    } catch {
      // Lỗi mạng / hết giờ: im lặng, hẹn lại; quá MAX_TRIES lần thì bỏ.
      const cur = state.items.find((x) => x.id === id)
      if (!cur) return
      const tries = cur.tries + 1
      if (tries >= MAX_TRIES) return drop(id)
      state.items = state.items.map((x) => (x.id === id ? { ...x, tries, retryAt: deps.now() + RETRY_MS } : x))
      save()
      if (!timer) {
        timer = true
        schedule(() => {
          timer = false
          pump()
        }, RETRY_MS)
      }
    }
  }

  function pump() {
    if (!deps.online()) return settleIdle()
    const now = deps.now()
    while (inflight.size < CONCURRENCY) {
      const next = state.items.find((x) => !inflight.has(x.id) && (!x.retryAt || x.retryAt <= now))
      if (!next) break
      inflight.add(next.id)
      void process(next).finally(() => {
        inflight.delete(next.id)
        pump()
      })
    }
    if (!inflight.size) {
      void translatePending()
      settleIdle()
    }
  }

  /** Thêm từ vào hàng đợi (bỏ từ không phải từ vựng, đã có ví dụ trong kho, đang chờ). */
  function ensure(ids: readonly string[]) {
    const have = new Set(state.items.map((x) => x.id))
    const stored = deps.stored()
    let added = false
    for (const id of ids) {
      if (have.has(id) || stored[id] || !deps.isVocab(id)) continue
      have.add(id)
      state.items.push({ id, tries: 0 })
      added = true
    }
    if (added) save()
    pump()
  }

  const triedToday = (id: string, how: 'g' | 'm') => {
    const v = state.tried[id]
    return Boolean(v && v.startsWith(`${dayKey(deps.now())}|`) && v.slice(11).includes(how))
  }
  const markTried = (id: string, how: 'g' | 'm') => {
    const day = dayKey(deps.now())
    const v = state.tried[id]
    const prev = v && v.startsWith(`${day}|`) ? v.slice(11) : ''
    state.tried[id] = `${day}|${prev.includes(how) ? prev : prev + how}`
  }

  /** Dịch các câu đang chỉ có tiếng Anh (hoặc chỉ có câu Nhật): Gemini theo lô → MyMemory → giữ nguyên, thử lại sau. */
  function translatePending(): Promise<void> {
    if (translating) return translating
    translating = (async () => {
      if (!deps.online()) return
      const pending = () => Object.entries(deps.stored()).filter(([, ex]) => ex.trLang === 'en')
      const apply = (id: string, tr: string, by: 'gemini' | 'mymemory') => {
        const cur = deps.stored()[id]
        if (cur && cur.trLang === 'en' && tr) deps.save(id, { ...cur, tr, trLang: 'vi', trBy: by, at: deps.now() })
      }
      // Dọn dấu "đã thử" của từ không còn chờ dịch.
      const waiting = new Set(pending().map(([id]) => id))
      for (const id of Object.keys(state.tried)) if (!waiting.has(id)) delete state.tried[id]

      if (deps.geminiAvailable()) {
        const list = pending().filter(([id]) => !triedToday(id, 'g'))
        for (let i = 0; i < list.length; i += BATCH) {
          const batch = list.slice(i, i + BATCH)
          try {
            const out = await deps.translateAi(batch.map(([, ex]) => ({ ja: ex.ja, ...(ex.tr ? { en: ex.tr } : {}) })))
            batch.forEach(([id], k) => (out[k] ? apply(id, out[k], 'gemini') : markTried(id, 'g')))
          } catch {
            batch.forEach(([id]) => markTried(id, 'g'))
          }
        }
      }
      for (const [id, ex] of pending()) {
        if (triedToday(id, 'm')) continue
        if (!deps.online()) break
        try {
          apply(id, await deps.translateMyMemory(ex.ja), 'mymemory')
        } catch (e) {
          if (e instanceof QuotaError) break
          markTried(id, 'm')
        }
      }
      save()
    })().finally(() => {
      translating = null
      settleIdle()
    })
    return translating
  }

  return {
    ensure,
    pump,
    translatePending,
    /** Chờ tới khi hết việc có thể làm ngay (test). */
    idle(): Promise<void> {
      return new Promise((resolve) => {
        idleWaiters.push(resolve)
        settleIdle()
      })
    },
    snapshot: (): QueueState => ({ items: [...state.items], tried: { ...state.tried } }),
  }
}

export type ExampleQueue = ReturnType<typeof createExampleQueue>
