import { describe, expect, it } from 'vitest'
import { createBackup, parseBackup } from './backup'
import { hasExample, isMachineTranslated, pickExample, savedExampleOf } from './exampleSource'
import { MYMEMORY_DAILY_CHARS, QuotaError, parseBatch, quotaAllows, translateMyMemory, type QuotaStore } from './examples/translate'
import { addedRefs, addEntries, addItem, createBook, initialState } from './notebooks'
import { mergeWordExamples, sanitizeWordExamples, type WordExample } from './wordExamples'

const ex = (over: Partial<WordExample> = {}): WordExample => ({ ja: '水を飲む。', tr: 'Uống nước.', trLang: 'vi', trBy: 'source', src: 'tatoeba', tid: 1, at: 10, ...over })

describe('kho wordExamples', () => {
  it('sanitize: bỏ id lạ / câu rỗng; giá trị lạ về mặc định an toàn; cắt độ dài', () => {
    const r = sanitizeWordExamples({
      'n5-e3d391e7': ex(),
      'u-12345678': { ja: '会議', tr: '', trLang: 'xx', src: 'hack', tid: -1, at: 'x' },
      'aw-12345678': { ja: 'あ'.repeat(400), tr: 'b'.repeat(600), trLang: 'vi', trBy: 'gemini', src: 'user', at: 5 },
      'khong-hop-le': ex(),
      'n4-aaaaaaaa': { ja: '  ', tr: 'x' },
    })!
    expect(Object.keys(r).sort()).toEqual(['aw-12345678', 'n5-e3d391e7', 'u-12345678'])
    expect(r['u-12345678']).toEqual({ ja: '会議', tr: '', trLang: 'en', src: 'tatoeba', at: 0 })
    expect(r['aw-12345678'].ja).toHaveLength(300)
    expect(r['aw-12345678'].tr).toHaveLength(500)
    expect(r['aw-12345678']).toMatchObject({ trBy: 'gemini', src: 'user' })
    expect(sanitizeWordExamples([])).toBeNull()
  })

  it('gộp: câu lưu sau (at lớn hơn) thắng', () => {
    const r = mergeWordExamples({ a: ex({ at: 5 }), b: ex({ at: 20 }) }, { a: ex({ tr: 'mới', at: 9 }), b: ex({ tr: 'cũ', at: 1 }), c: ex() })
    expect(r.map.a.tr).toBe('mới')
    expect(r.map.b.tr).toBe('Uống nước.')
    expect([r.added, r.updated]).toEqual([1, 1])
  })

  it('Xuất / Nhập tiến độ giữ câu ví dụ', () => {
    const map = { 'n5-e3d391e7': ex() }
    const b = createBackup({}, 20, {}, new Date(0), undefined, undefined, undefined, { wordExamples: map })
    const r = parseBackup(JSON.stringify(b))
    expect(r.ok && r.backup.wordExamples).toEqual(map)
  })
})

describe('thứ tự nguồn câu ví dụ', () => {
  const item = { example: { ja: '水です。', vi: 'Là nước.' } }
  const saved = { ja: '水がほしい。', tr: 'Muốn nước.', src: 'tatoeba' as const, tid: 7 }
  it('dữ liệu → sổ tay → kho; câu người dùng chọn thắng tất cả', () => {
    expect(pickExample(item, saved, ex())).toMatchObject({ ja: '水です。', from: 'data' })
    expect(pickExample({}, saved, ex())).toMatchObject({ ja: '水がほしい。', tid: 7, from: 'notebook' })
    expect(pickExample({}, undefined, ex({ trLang: 'en', tr: 'Drink water.', trBy: undefined }))).toMatchObject({ trLang: 'en', from: 'store' })
    expect(pickExample(item, saved, ex({ src: 'user', ja: '選んだ文。' }))).toMatchObject({ ja: '選んだ文。', from: 'store' })
    expect(pickExample({}, undefined, undefined)).toBeNull()
    expect(hasExample({}, undefined, undefined)).toBe(false)
    expect(isMachineTranslated({ trBy: 'mymemory' })).toBe(true)
    expect(isMachineTranslated({ trBy: 'source' })).toBe(false)
  })
  it('câu lưu trong sổ tay: lấy câu đầu theo thứ tự sổ', () => {
    let s = createBook(initialState(0), 'B', 'ai', 'nb-1', 1)
    s = addEntries(s, 'nb-1', [{ ref: 'w', examples: [{ ja: 'A。', tr: 'a', src: 'import' }] }], 2).state
    s = addItem(s, 'default', 'w', 3)
    expect(savedExampleOf(s, 'w')?.ja).toBe('A。')
    expect(savedExampleOf(s, 'x')).toBeUndefined()
  })
})

describe('sự kiện thêm mục vào sổ tay', () => {
  it('addedRefs: chỉ mục mới, không lặp, kể cả thêm vào sổ khác', () => {
    let a = createBook(initialState(0), 'B', 'ai', 'nb-1', 1)
    a = addItem(a, 'default', 'n5-1', 2)
    let b = addItem(a, 'nb-1', 'n5-1', 3)
    expect(addedRefs(a, b)).toEqual([])
    b = addItem(b, 'nb-1', 'n5-2', 4)
    b = addItem(b, 'default', 'n5-2', 4)
    expect(addedRefs(a, b)).toEqual(['n5-2'])
  })
})

describe('dịch câu ví dụ', () => {
  const quota = (): QuotaStore & { v: ReturnType<QuotaStore['get']> } => {
    const q = { v: null as ReturnType<QuotaStore['get']>, get: () => q.v, set: (v: NonNullable<ReturnType<QuotaStore['get']>>) => void (q.v = v) }
    return q
  }
  const ok = (text: string) => async () => new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: text } }))

  it('MyMemory: chỉ gửi câu, đếm ký tự theo ngày, hết quota thì dừng tới hôm sau', async () => {
    const q = quota()
    const urls: string[] = []
    const f = (async (u: string) => {
      urls.push(u)
      return ok('Tôi uống nước.')()
    }) as unknown as typeof fetch
    const day1 = new Date(2026, 0, 5, 12).getTime()
    expect(await translateMyMemory('水を飲む。', { fetch: f, quota: q, now: day1 })).toBe('Tôi uống nước.')
    expect(urls[0]).toBe('https://api.mymemory.translated.net/get?q=%E6%B0%B4%E3%82%92%E9%A3%B2%E3%82%80%E3%80%82&langpair=ja|vi')
    expect(q.v).toMatchObject({ chars: 5 })
    q.v = { ...q.v!, chars: MYMEMORY_DAILY_CHARS - 2 }
    await expect(translateMyMemory('水を飲む。', { fetch: f, quota: q, now: day1 })).rejects.toBeInstanceOf(QuotaError)
    expect(urls).toHaveLength(1)
    // qua 4:00 sáng hôm sau: dùng lại được
    expect(quotaAllows(q, 5, new Date(2026, 0, 6, 4, 1).getTime())).toBe(true)
  })

  it('MyMemory: 429 / responseStatus 403 → dừng cả ngày; câu báo lỗi viết hoa → lỗi thường', async () => {
    const q = quota()
    const now = new Date(2026, 0, 5, 12).getTime()
    const r429 = (async () => new Response('', { status: 429 })) as unknown as typeof fetch
    await expect(translateMyMemory('あ', { fetch: r429, quota: q, now })).rejects.toBeInstanceOf(QuotaError)
    expect(quotaAllows(q, 1, now)).toBe(false)
    const q2 = quota()
    const warn = ok('MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY')
    await expect(translateMyMemory('あ', { fetch: warn as unknown as typeof fetch, quota: q2, now })).rejects.not.toBeInstanceOf(QuotaError)
  })

  it('đọc mảng dịch theo lô (đúng số câu)', () => {
    expect(parseBatch('```json\n["a", " b "]\n```', 2)).toEqual(['a', 'b'])
    expect(() => parseBatch('["a"]', 2)).toThrow()
    expect(() => parseBatch('không có', 1)).toThrow()
  })
})
