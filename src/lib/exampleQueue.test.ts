import { describe, expect, it } from 'vitest'
import { MAX_TRIES, RETRY_MS, createExampleQueue, type QueueDeps, type QueueState } from './exampleQueue'
import { memoryStore } from './examples/cache'
import type { Candidate } from './examples/tatoeba'
import { QuotaError } from './examples/translate'
import type { WordExample } from './wordExamples'
import type { VocabItem } from '../types'

const DAY1 = new Date(2026, 0, 5, 12).getTime()

function setup(over: Partial<QueueDeps> & { words?: Record<string, Partial<VocabItem>> } = {}) {
  const env = {
    t: DAY1,
    online: true,
    stored: {} as Record<string, WordExample>,
    persisted: null as QueueState | null,
    fetches: [] as string[],
    active: 0,
    maxActive: 0,
    ai: [] as number[],
    mm: [] as string[],
    timers: [] as (() => void)[],
    results: {} as Record<string, Candidate[]>,
    fail: new Set<string>(),
  }
  const words = over.words ?? {}
  const deps: QueueDeps = {
    now: () => env.t,
    online: () => env.online,
    isVocab: (id) => id.startsWith('n5-'),
    resolve: async (id) => ({ id, word: words[id]?.word ?? id.slice(3), reading: '', meaning: 'x', ...words[id] }) as VocabItem,
    hasExample: (item) => Boolean(item.example) || Boolean(env.stored[item.id]),
    cache: memoryStore(),
    fetchExamples: async (t) => {
      env.fetches.push(t.query)
      env.active++
      env.maxActive = Math.max(env.maxActive, env.active)
      await new Promise((r) => setTimeout(r, 5))
      env.active--
      if (env.fail.has(t.query)) throw new Error('net')
      return { items: env.results[t.query] ?? [], next: null }
    },
    stored: () => env.stored,
    save: (id, ex) => void (env.stored = { ...env.stored, [id]: ex }),
    geminiAvailable: () => false,
    translateAi: async (list) => {
      env.ai.push(list.length)
      return list.map((x) => `vi:${x.ja}`)
    },
    translateMyMemory: async (ja) => {
      env.mm.push(ja)
      return `mm:${ja}`
    },
    load: () => env.persisted,
    persist: (s) => void (env.persisted = JSON.parse(JSON.stringify(s))),
    schedule: (fn) => void env.timers.push(fn),
    ...over,
  }
  return { env, deps, q: createExampleQueue(deps) }
}

const cand = (ja: string, tr: { vi?: string; en?: string }, tid = 1): Candidate => ({ key: `t:${tid}`, ja, ...tr, src: 'tatoeba', tid })

describe('hàng đợi câu ví dụ', () => {
  it('bỏ id không phải từ vựng, trùng, đã có câu trong kho; lưu câu có dịch tiếng Việt', async () => {
    const { env, q } = setup()
    env.stored['n5-old'] = { ja: 'x', tr: 'y', trLang: 'vi', src: 'tatoeba', at: 1 }
    env.results['水'] = [cand('水を飲む。', { en: 'I drink water.' }, 1), cand('水が冷たい。', { vi: 'Nước lạnh.' }, 2)]
    q.ensure(['n5-水', 'n5-水', 'kj-12345678', 'n5-old'])
    expect(q.snapshot().items.map((x) => x.id)).toEqual(['n5-水'])
    await q.idle()
    expect(env.fetches).toEqual(['水'])
    // ưu tiên câu có bản dịch tiếng Việt
    expect(env.stored['n5-水']).toEqual({ ja: '水が冷たい。', tr: 'Nước lạnh.', trLang: 'vi', trBy: 'source', src: 'tatoeba', tid: 2, at: DAY1 })
    expect(q.snapshot().items).toEqual([])
  })

  it('từ đã có ví dụ (dữ liệu) thì không gọi mạng', async () => {
    const { env, q } = setup({ words: { 'n5-a': { example: { ja: 'あ。', vi: 'a' } } } })
    q.ensure(['n5-a'])
    await q.idle()
    expect(env.fetches).toEqual([])
    expect(env.stored).toEqual({})
  })

  it('offline: không làm gì, giữ hàng (lưu localStorage); có mạng lại thì chạy tiếp, kể cả ở phiên sau', async () => {
    const a = setup()
    a.env.online = false
    a.q.ensure(['n5-猫'])
    await a.q.idle()
    expect(a.env.fetches).toEqual([])
    expect(a.env.persisted?.items.map((x) => x.id)).toEqual(['n5-猫'])
    // mở lại app: nạp hàng đã lưu
    const b = setup({ load: () => a.env.persisted })
    b.env.results['猫'] = [cand('猫がいる。', { vi: 'Có con mèo.' })]
    b.q.pump()
    await b.q.idle()
    expect(b.env.stored['n5-猫'].tr).toBe('Có con mèo.')
  })

  it('tối đa 2 request cùng lúc', async () => {
    const { env, q } = setup()
    q.ensure(['n5-a', 'n5-b', 'n5-c', 'n5-d', 'n5-e'])
    await q.idle()
    expect(env.fetches).toHaveLength(5)
    expect(env.maxActive).toBe(2)
  })

  it('"không tìm thấy" ghi vào cache: 30 ngày không hỏi lại, sau đó hỏi lại', async () => {
    const { env, q, deps } = setup()
    q.ensure(['n5-zz'])
    await q.idle()
    expect(env.fetches).toEqual(['zz'])
    expect((await deps.cache.get('n5-zz'))?.items).toEqual([])
    q.ensure(['n5-zz'])
    await q.idle()
    expect(env.fetches).toEqual(['zz'])
    env.t += 31 * 86_400_000
    q.ensure(['n5-zz'])
    await q.idle()
    expect(env.fetches).toEqual(['zz', 'zz'])
  })

  it('lỗi mạng: im lặng, thử lại sau 10 phút, quá số lần thì bỏ', async () => {
    const { env, q } = setup()
    env.fail.add('err')
    q.ensure(['n5-err'])
    await q.idle()
    expect(q.snapshot().items[0]).toMatchObject({ tries: 1, retryAt: DAY1 + RETRY_MS })
    for (let i = 1; i < MAX_TRIES; i++) {
      env.t += RETRY_MS
      env.timers.splice(0).forEach((f) => f())
      q.pump()
      await q.idle()
    }
    expect(env.fetches).toHaveLength(MAX_TRIES)
    expect(q.snapshot().items).toEqual([])
    expect(env.stored).toEqual({})
  })

  it('câu chỉ có tiếng Anh: Gemini dịch theo lô 20 câu', async () => {
    const { env, q } = setup({ geminiAvailable: () => true })
    for (let i = 0; i < 25; i++) env.stored[`n5-${i}`] = { ja: `文${i}。`, tr: `Sentence ${i}.`, trLang: 'en', src: 'tatoeba', at: 1 }
    await q.translatePending()
    expect(env.ai).toEqual([20, 5])
    expect(env.mm).toEqual([])
    expect(env.stored['n5-3']).toMatchObject({ tr: 'vi:文3。', trLang: 'vi', trBy: 'gemini', at: DAY1 })
  })

  it('không có Gemini / AI lỗi → MyMemory; vẫn lỗi thì giữ EN, cùng ngày không thử lại, hôm sau thử lại', async () => {
    let mmFail = true
    const { env, q } = setup({
      geminiAvailable: () => true,
      translateAi: async () => {
        throw new Error('busy')
      },
      translateMyMemory: async (ja) => {
        env.mm.push(ja)
        if (mmFail) throw new Error('net')
        return `mm:${ja}`
      },
    })
    env.stored['n5-a'] = { ja: '犬。', tr: 'Dog.', trLang: 'en', src: 'tatoeba', at: 1 }
    await q.translatePending()
    expect(env.mm).toEqual(['犬。'])
    expect(env.stored['n5-a'].trLang).toBe('en')
    await q.translatePending()
    expect(env.mm).toEqual(['犬。'])
    env.t += 86_400_000
    mmFail = false
    await q.translatePending()
    expect(env.stored['n5-a']).toMatchObject({ tr: 'mm:犬。', trLang: 'vi', trBy: 'mymemory' })
  })

  it('MyMemory hết quota: dừng cả lượt (không gửi câu tiếp theo)', async () => {
    const { env, q } = setup({
      translateMyMemory: async (ja) => {
        env.mm.push(ja)
        throw new QuotaError('quota')
      },
    })
    env.stored['n5-a'] = { ja: 'A。', tr: 'A.', trLang: 'en', src: 'tatoeba', at: 1 }
    env.stored['n5-b'] = { ja: 'B。', tr: 'B.', trLang: 'en', src: 'tatoeba', at: 1 }
    await q.translatePending()
    expect(env.mm).toEqual(['A。'])
  })

  it('tìm xong câu chỉ có tiếng Anh thì dịch luôn', async () => {
    const { env, q } = setup()
    env.results['鳥'] = [cand('鳥が飛ぶ。', { en: 'Birds fly.' })]
    q.ensure(['n5-鳥'])
    await q.idle()
    expect(env.stored['n5-鳥']).toMatchObject({ ja: '鳥が飛ぶ。', tr: 'mm:鳥が飛ぶ。', trLang: 'vi', trBy: 'mymemory' })
  })
})
