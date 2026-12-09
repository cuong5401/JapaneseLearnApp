import { aiSettings } from './ai/settings'
import { createExampleQueue, type ExampleQueue, type QueueState } from './exampleQueue'
import { hasExample, savedExampleOf } from './exampleSource'
import { exampleStore } from './examples/cache'
import { fetchTatoeba } from './examples/tatoeba'
import { geminiAvailable, translateBatchAi, translateMyMemory } from './examples/translate'
import { notebooks } from './notebooks'
import { wordExamples } from './wordExamples'
import { isVocabId, resolveWord } from './wordLookup'

/**
 * Hàng đợi câu ví dụ chạy trong app (một bản cho cả app): nối store sổ tay / wordExamples, cache IndexedDB, Tatoeba,
 * dịch Gemini / MyMemory. Tải lười (main.tsx sau khi render, hook usePrefetchExamples).
 */
const KEY = 'jla:example-queue'

function load(): QueueState | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<QueueState> | null
    if (!raw || !Array.isArray(raw.items)) return null
    const items = raw.items
      .filter((x) => x && typeof x.id === 'string')
      .map((x) => ({ id: x.id, tries: Number.isFinite(x.tries) ? x.tries : 0, ...(Number.isFinite(x.retryAt) ? { retryAt: x.retryAt } : {}) }))
    const tried = raw.tried && typeof raw.tried === 'object' ? (raw.tried as Record<string, string>) : {}
    return { items, tried }
  } catch {
    return null
  }
}

let queue: ExampleQueue | null = null

export function exampleQueue(): ExampleQueue {
  if (queue) return queue
  queue = createExampleQueue({
    now: () => Date.now(),
    online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    isVocab: isVocabId,
    resolve: resolveWord,
    hasExample: (item) => hasExample(item, savedExampleOf(notebooks.getSnapshot(), item.id), wordExamples.get(item.id)),
    cache: exampleStore(),
    fetchExamples: (t) => fetchTatoeba(t),
    stored: () => wordExamples.getSnapshot(),
    save: (id, ex) => wordExamples.set(id, ex),
    geminiAvailable,
    translateAi: (list) => translateBatchAi(list),
    translateMyMemory: (ja) => translateMyMemory(ja),
    load,
    persist: (s) => {
      try {
        localStorage.setItem(KEY, JSON.stringify(s))
      } catch {
        /* hết chỗ: bỏ qua */
      }
    },
  })
  start(queue)
  return queue
}

function start(q: ExampleQueue) {
  // Thêm từ vào sổ tay bằng bất kỳ cách nào (đánh dấu, lưu nhanh, sổ AI, nhập văn bản…).
  notebooks.onItemsAdded((refs) => q.ensure(refs.filter(isVocabId)))
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => q.pump())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') q.pump()
    })
  }
  // Vừa có key Gemini → dịch ngay các câu đang chỉ có tiếng Anh.
  let had = geminiAvailable()
  aiSettings.subscribe(() => {
    const now = geminiAvailable()
    if (now && !had) void q.translatePending()
    had = now
  })
  q.pump()
}

/** Tìm câu ví dụ cho các từ chưa có (bỏ id không phải từ vựng). */
export function ensureExamples(ids: readonly string[]) {
  exampleQueue().ensure(ids)
}

/** Khởi động hàng đợi (main.tsx): làm tiếp phần còn dở từ lần trước, thử dịch lại câu tiếng Anh. */
export function startExampleQueue() {
  exampleQueue()
}
