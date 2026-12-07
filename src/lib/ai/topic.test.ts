import { beforeEach, describe, expect, it } from 'vitest'
import { mock } from './mock'
import { aiSettings } from './settings'
import { streamTopicWords } from './topic'
import { AiError } from './types'
import type { TopicOptions, TopicWord } from '../topicWords'

const opts: TopicOptions = { topic: 'Nhà hàng', level: 'N5', count: 20, pos: 'all', examples: true }

describe('streamTopicWords (provider mock)', () => {
  beforeEach(() => {
    aiSettings.setProvider('mock')
    mock.delay = 0
  })

  it('trả từng từ hợp lệ, bỏ mục trùng và cách đọc romaji', async () => {
    const words: TopicWord[] = []
    const run = await streamTopicWords(opts, [], (w) => words.push(w))
    expect(words.map((w) => w.word)).toEqual(['水', '料理', 'メニュー', 'お茶', '割り勘', '注文', 'お冷', '取り皿'])
    expect(run).toEqual({ received: 8, rejected: 1 })
    expect(words[0]).toMatchObject({ reading: 'みず', meaning: 'nước (lọc)', example: { ja: 'お水をください。' } })
  })

  it('"Tìm thêm" gửi kèm danh sách đã có → từ khác', async () => {
    const words: string[] = []
    await streamTopicWords(opts, ['水', '料理'], (w) => words.push(w.word))
    expect(words).toEqual(['箸', '乾杯', 'お通し', '大盛り', 'デザート'])
  })

  it('JSON lỗi: thử lại 1 lần, vẫn lỗi thì báo bad_json, giữ phần đã nhận', async () => {
    const words: string[] = []
    const err = await streamTopicWords({ ...opts, topic: 'Nhà hàng #badjson' }, [], (w) => words.push(w.word)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AiError)
    expect((err as AiError).kind).toBe('bad_json')
    expect(words).toEqual(['箸'])
  })

  it('lỗi key / hết lượt từ provider', async () => {
    const kind = (topic: string) => streamTopicWords({ ...opts, topic }, [], () => {}).catch((e: AiError) => e.kind)
    expect(await kind('#401')).toBe('auth')
    expect(await kind('#429')).toBe('quota')
  })
})
