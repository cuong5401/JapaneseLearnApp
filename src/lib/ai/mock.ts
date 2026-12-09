import { AiError, type AiProvider, type AiRequest } from './types'

/**
 * Nhà cung cấp giả để test (Vitest, Playwright): không gọi mạng, trả lời dần theo kịch bản.
 * Chỉ được đăng ký ở bản dev (xem ./index.ts), không có trong bản build.
 *  - "#401" trong câu hỏi → lỗi key; "#429" → hết hạn mức; "#offline" → mất mạng; "#table" → bảng rộng 6 cột.
 */
export const MOCK_REPLY = [
  'Từ **',
  '日本語{にほんご}',
  '** nghĩa là ',
  'tiếng Nhật.\n\n',
  '- Ví dụ: ',
  '日本語{にほんご}を',
  '勉強{べんきょう}しています。',
  '\n- Dịch: Tôi đang học tiếng Nhật.\n\n',
  '```kotonoha-words\n',
  '[{"word":"日本語","reading":"にほんご","meaning":"tiếng Nhật","hanViet":"NHẬT BẢN NGỮ"},',
  '{"word":"勉強","reading":"べんきょう","meaning":"học tập","hanViet":"MIỄN CƯỜNG"}]\n',
  '```',
]

/** Bảng rộng (6 cột, chữ Nhật dài) để test cuộn ngang trong khung chat. */
export const MOCK_TABLE = [
  'So sánh:\n\n',
  '| Từ | Cách đọc | Nghĩa | Ví dụ | Dịch | Ghi chú |\n',
  '|---|---|---|---|---|---|\n',
  '| 把握 | はあく | nắm bắt | 状況を正確に把握する必要があります | Cần nắm bắt tình hình chính xác | Văn viết, trang trọng |\n',
  '| 理解 | りかい | hiểu | 日本の文化をもっと深く理解したいです | Tôi muốn hiểu sâu hơn văn hóa Nhật | Dùng rộng rãi |\n',
]

/**
 * Gợi ý từ theo chủ đề (lib/ai/topic.ts) cho test: lần đầu 8 từ hợp lệ (4 có trong Kotonoha: 水, 料理, お茶, 注文;
 * 4 từ mới) + 1 mục trùng + 1 mục cách đọc romaji (bị loại); "Tìm thêm" (có danh sách "Đã có") trả 5 từ khác.
 * "#badjson" trong chủ đề → JSON hỏng (cả lần thử lại).
 */
export const MOCK_TOPIC = [
  { word: '水', reading: 'みず', meaning: 'nước (lọc)', hanViet: 'THỦY', pos: 'noun', level: 'N5', example: { ja: 'お水をください。', vi: 'Cho tôi nước lọc.' } },
  { word: '料理', reading: 'りょうり', meaning: 'món ăn', hanViet: 'LIỆU LÝ', pos: 'noun', level: 'N5', example: { ja: 'この料理はおいしいです。', vi: 'Món này ngon.' } },
  { word: 'メニュー', reading: 'メニュー', meaning: 'thực đơn', hanViet: '', pos: 'noun', level: 'N5', example: { ja: 'メニューを見せてください。', vi: 'Cho tôi xem thực đơn.' } },
  { word: 'お茶', reading: 'おちゃ', meaning: 'trà', hanViet: 'TRÀ', pos: 'noun', level: 'N5', example: { ja: 'お茶をもう一杯ください。', vi: 'Cho tôi thêm một cốc trà.' } },
  { word: '割り勘', reading: 'わりかん', meaning: 'chia tiền', hanViet: 'CÁT KHÁM', pos: 'noun', level: 'N2', example: { ja: '今日は割り勘にしましょう。', vi: 'Hôm nay chia tiền nhé.' } },
  { word: '料理', reading: 'りょうり', meaning: 'món ăn', hanViet: 'LIỆU LÝ', pos: 'noun', level: 'N5', example: { ja: '料理を注文した。', vi: 'Đã gọi món.' } },
  { word: '注文', reading: 'ちゅうもん', meaning: 'gọi món', hanViet: 'CHÚ VĂN', pos: 'noun', level: 'N4', example: { ja: '注文をお願いします。', vi: 'Cho tôi gọi món.' } },
  { word: 'レストラン', reading: 'resutoran', meaning: 'nhà hàng', hanViet: '', pos: 'noun', level: 'N5', example: { ja: '', vi: '' } },
  { word: 'お冷', reading: 'おひや', meaning: 'nước lạnh (ở quán)', hanViet: 'LÃNH', pos: 'noun', level: 'N2', example: { ja: 'お冷をください。', vi: 'Cho tôi cốc nước lạnh.' } },
  { word: '取り皿', reading: 'とりざら', meaning: 'đĩa chia thức ăn', hanViet: 'THỦ MÃNH', pos: 'noun', level: 'N2', example: { ja: '取り皿を二枚ください。', vi: 'Cho tôi hai cái đĩa nhỏ.' } },
]
export const MOCK_TOPIC_MORE = [
  { word: '箸', reading: 'はし', meaning: 'đũa', hanViet: 'TRỨ', pos: 'noun', level: 'N5', example: { ja: 'お箸をください。', vi: 'Cho tôi đôi đũa.' } },
  { word: '乾杯', reading: 'かんぱい', meaning: 'cạn ly', hanViet: 'CAN BÔI', pos: 'phrase', level: 'N4', example: { ja: '乾杯しましょう。', vi: 'Cạn ly nào.' } },
  { word: 'お通し', reading: 'おとおし', meaning: 'món khai vị tính phí', hanViet: 'THÔNG', pos: 'noun', level: 'N1', example: { ja: 'お通しは三百円です。', vi: 'Món khai vị là 300 yên.' } },
  { word: '大盛り', reading: 'おおもり', meaning: 'suất lớn', hanViet: 'ĐẠI THỊNH', pos: 'noun', level: 'N2', example: { ja: '大盛りでお願いします。', vi: 'Cho tôi suất lớn.' } },
  { word: 'デザート', reading: 'デザート', meaning: 'món tráng miệng', hanViet: '', pos: 'noun', level: 'N4', example: { ja: 'デザートは何がありますか。', vi: 'Có món tráng miệng gì?' } },
]

/** Cắt chuỗi thành mẩu ~48 ký tự (giả lập stream). */
const chunks = (s: string) => s.match(/[\s\S]{1,48}/g) ?? []

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      reject(new AiError('aborted'))
    })
  })

export const mock: AiProvider & { delay: number } = {
  id: 'mock',
  delay: 120,
  async *stream(req: AiRequest) {
    const last = req.messages[req.messages.length - 1]?.text ?? ''
    await wait(mock.delay, req.signal)
    if (last.includes('#401')) throw new AiError('auth', 'mock', 401)
    if (last.includes('#429')) throw new AiError('quota', 'mock', 429)
    if (last.includes('#offline')) throw new AiError('network')
    // Gọi một lần (lib/ai/complete.ts): câu ví dụ / bản dịch giả cho test.
    if (last.includes('[kotonoha-examples]')) {
      yield JSON.stringify([
        { ja: 'AIが作った例文その一です。', vi: 'Câu ví dụ AI tạo số một.' },
        { ja: 'AIが作った二つ目の文です。', vi: 'Câu thứ hai AI tạo.' },
        { ja: 'これは三つ目の例文です。', vi: 'Đây là câu ví dụ thứ ba.' },
      ])
      return
    }
    if (last.includes('[kotonoha-topic]')) {
      const more = /Đã có|既出/.test(last)
      const text = last.includes('#badjson')
        ? '{"words":[{"word":"箸","reading":"はし","meaning":"đũa","hanViet":"TRỨ","pos":"noun","level":"N5","example":{"ja":"","vi":""}},{"word":"皿'
        : JSON.stringify({ words: more ? MOCK_TOPIC_MORE : MOCK_TOPIC })
      for (const part of chunks(text)) {
        if (req.signal?.aborted) throw new AiError('aborted')
        yield part
        await wait(mock.delay / 4, req.signal)
      }
      return
    }
    if (last.includes('[kotonoha-translate-batch]')) {
      // Dịch theo lô: một chuỗi cho mỗi dòng "n. câu" (đúng thứ tự, đúng số câu).
      const n = (last.match(/^\d+\. /gm) ?? []).length
      yield JSON.stringify(Array.from({ length: n }, (_, i) => `Bản dịch AI ${i + 1}.`))
      return
    }
    if (last.includes('[kotonoha-translate]')) {
      yield 'Bản dịch tiếng Việt (AI).'
      return
    }
    for (const part of last.includes('#table') ? MOCK_TABLE : MOCK_REPLY) {
      if (req.signal?.aborted) throw new AiError('aborted')
      yield part
      await wait(mock.delay, req.signal)
    }
  },
}
