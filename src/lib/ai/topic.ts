import { createItemReader, checkWord, TOPIC_SCHEMA, wordKey, type TopicOptions, type TopicWord } from '../topicWords'
import { aiContent } from './content'
import { loadProvider } from './providers'
import { aiSettings } from './settings'
import { AiError } from './types'
import { t } from '../../i18n'

export interface TopicRun {
  /** Số từ hợp lệ đã nhận (sau khi kiểm tra) */
  received: number
  /** Số mục AI trả về bị loại (cách đọc không phải kana, thiếu nghĩa…) */
  rejected: number
}

/**
 * Gọi AI gợi ý từ theo chủ đề, trả từng từ ngay khi AI viết xong mục đó (structured output, stream).
 * `exclude`: từ đã có trong danh sách (cho "Tìm thêm"). JSON lỗi → tự thử lại 1 lần (gửi kèm từ đã nhận để không
 * lặp); vẫn lỗi thì ném AiError('bad_json') — các từ đã nhận trước đó vẫn được giữ ở bên gọi.
 */
export async function streamTopicWords(
  opts: TopicOptions,
  exclude: readonly string[],
  onWord: (w: TopicWord) => void,
  signal?: AbortSignal,
): Promise<TopicRun> {
  const { provider, hasKey } = aiSettings.getSnapshot()
  if (!hasKey) throw new AiError('auth', t('ai.noKey'))
  const ai = await loadProvider(provider)
  const content = aiContent().topic
  const seen = new Set<string>()
  const got: string[] = []
  let rejected = 0

  for (let attempt = 0; attempt < 2; attempt++) {
    const reader = createItemReader()
    const want = Math.max(5, opts.count - got.length)
    const user = content.user({ ...opts, count: attempt === 0 ? opts.count : want, exclude: [...exclude, ...got] })
    const stream = ai.stream({
      apiKey: aiSettings.key(),
      model: aiSettings.model(),
      system: content.system,
      messages: [{ role: 'user', text: user }],
      json: { schema: TOPIC_SCHEMA },
      maxTokens: 16000,
      signal,
    })
    for await (const chunk of stream) {
      for (const raw of reader.push(chunk)) {
        const w = checkWord(raw)
        if (!w) {
          rejected++
          continue
        }
        const k = wordKey(w)
        if (seen.has(k)) continue
        seen.add(k)
        got.push(w.word)
        onWord(w)
      }
    }
    if (reader.done && reader.validJson()) return { received: got.length, rejected }
    // JSON hỏng / bị cắt giữa chừng: đủ số từ rồi thì thôi, chưa đủ thì thử lại một lần.
    if (got.length >= opts.count) return { received: got.length, rejected }
  }
  throw new AiError('bad_json')
}
