import { describe, expect, it } from 'vitest'
import { createBackup, parseBackup } from './backup'
import { addCustomWords, customToVocab, customWordId, isCustomWordId, mergeCustomWords, sanitizeCustomWords } from './customVocab'
import { addEntries, addItems, initialState, removeEverywhere, createBook, sanitizeState } from './notebooks'
import { isCurrentId } from '../data'
import { newCard, review } from './srs'

const word = { word: '割り勘', reading: 'わりかん', meaning: 'chia tiền', hanViet: 'CÁT KHÁM', pos: 'noun', example: { ja: '割り勘にしよう。', vi: 'Chia tiền nhé.' } }

describe('kho "Từ của tôi"', () => {
  it('id u-<8 hex> ổn định theo chữ + cách đọc, là id hợp lệ của app', () => {
    const id = customWordId('割り勘', 'わりかん')
    expect(id).toMatch(/^u-[0-9a-f]{8}$/)
    expect(customWordId('割り勘', 'わりかん')).toBe(id)
    expect(customWordId('割り勘', 'わりがん')).not.toBe(id)
    expect(isCustomWordId(id)).toBe(true)
    expect(isCustomWordId('aw-12345678')).toBe(false)
    expect(isCurrentId(id)).toBe(true)
  })

  it('thêm từ: trả id theo thứ tự, không ghi đè từ đã có (giữ chỗ người dùng đã sửa)', () => {
    const r1 = addCustomWords({}, [word], 100)
    const id = r1.ids[0]
    expect(r1.state[id]).toMatchObject({ word: '割り勘', reading: 'わりかん', src: 'ai', addedAt: 100, example: word.example })
    const edited = { ...r1.state, [id]: { ...r1.state[id], meaning: 'đã sửa', updatedAt: 200 } }
    const r2 = addCustomWords(edited, [word, { ...word, word: 'お冷', reading: 'おひや' }], 300)
    expect(r2.state[id].meaning).toBe('đã sửa')
    expect(r2.ids).toHaveLength(2)
    expect(Object.keys(r2.state)).toHaveLength(2)
    expect(customToVocab(r2.state[id])).toMatchObject({ id, word: '割り勘', reading: 'わりかん', hanViet: 'CÁT KHÁM', example: word.example })
  })

  it('sanitize bỏ id sai và mục thiếu chữ / nghĩa; gộp giữ bản sửa sau', () => {
    const id = customWordId('a', 'あ')
    const clean = sanitizeCustomWords({ [id]: { word: 'a', reading: 'あ', meaning: 'm', updatedAt: 5 }, 'x-1': { word: 'b', meaning: 'm' }, [customWordId('c', '')]: { word: 'c', meaning: '' } })!
    expect(Object.keys(clean)).toEqual([id])
    const newer = { ...clean[id], meaning: 'mới', updatedAt: 9 }
    const m = mergeCustomWords(clean, { [id]: newer, [customWordId('d', 'で')]: { ...clean[id], id: customWordId('d', 'で'), word: 'd' } })
    expect(m.added).toBe(1)
    expect(m.updated).toBe(1)
    expect(m.map[id].meaning).toBe('mới')
  })

  it('xuất / nhập tiến độ giữ kho "Từ của tôi"', () => {
    const { state } = addCustomWords({}, [word], 100)
    const backup = createBackup({}, 20, {}, new Date(0), undefined, undefined, undefined, { customWords: state })
    const r = parseBackup(JSON.stringify(backup))
    expect(r.ok && r.backup.customWords).toEqual(state)
  })

  it('sổ tay: thêm nhiều mục một lần (bỏ mục đã có), gỡ khỏi mọi sổ', () => {
    let s = createBook(initialState(0), 'Nhà hàng', 'ai', 'nb-1', 0)
    const r = addItems(s, 'nb-1', ['n5-1', 'u-00000001', 'n5-1'], 10)
    expect(r.added).toBe(2)
    expect(addItems(r.state, 'nb-1', ['n5-1', 'u-00000002'], 20).added).toBe(1)
    s = removeEverywhere(addItems(r.state, 'default', ['u-00000001'], 30).state, 'u-00000001', 40)
    expect(s.items['nb-1'].map((x) => x.ref)).toEqual(['n5-1'])
    expect(s.items.default).toEqual([])
  })

  it('SRS (FSRS) chạy với id u-…', () => {
    const id = customWordId('割り勘', 'わりかん')
    const card = newCard(id, 0)
    const { card: next } = review(card, 3, 1000, { retention: 0.9, maxInterval: 365, fuzz: false })
    expect(next.id).toBe(id)
    expect(next.reps).toBe(1)
    expect(next.due).toBeGreaterThan(1000)
  })
})

describe('nguồn "Tự nhập" (Nhập từ vựng)', () => {
  it("CustomWord.src nhận 'import'; dữ liệu cũ không có src hoặc giá trị lạ → 'ai'", () => {
    const id = customWordId('会議', 'かいぎ')
    const r = addCustomWords({}, [{ word: '会議', reading: 'かいぎ', meaning: 'cuộc họp', hanViet: 'hội nghị', src: 'import' }], 1)
    expect(r.state[id].src).toBe('import')
    expect(addCustomWords({}, [word], 1).state[customWordId(word.word, word.reading)].src).toBe('ai')
    const old = sanitizeCustomWords({ [id]: { word: '会議', reading: 'かいぎ', meaning: 'x', addedAt: 1 } })!
    expect(old[id].src).toBe('ai')
    expect(sanitizeCustomWords({ [id]: { word: '会議', reading: 'かいぎ', meaning: 'x', src: 'hack' } })![id].src).toBe('ai')
    // qua Xuất / Nhập tiến độ vẫn giữ 'import'
    const back = parseBackup(JSON.stringify(createBackup({}, 20, {}, new Date(0), undefined, undefined, undefined, { customWords: r.state })))
    expect(back.ok && back.backup.customWords?.[id].src).toBe('import')
  })

  it("SavedExample.src nhận 'import'; addEntries bỏ mục đã có trong sổ, gắn câu ví dụ", () => {
    let s = createBook(initialState(0), 'Văn phòng', 'ai', 'nb-1', 1)
    s = addItems(s, 'nb-1', ['n5-aaaaaaaa'], 2).state
    const r = addEntries(
      s,
      'nb-1',
      [
        { ref: 'n5-aaaaaaaa', examples: [{ ja: '文。', tr: 'câu', src: 'import' }] },
        { ref: 'u-12345678', examples: [{ ja: '明日会議があります。', tr: 'Ngày mai có cuộc họp.', src: 'import' }] },
        { ref: 'u-12345678' },
        { ref: 'u-87654321' },
      ],
      3,
    )
    expect(r.added).toEqual(['u-12345678', 'u-87654321'])
    const items = r.state.items['nb-1']
    expect(items.map((it) => it.ref)).toEqual(['n5-aaaaaaaa', 'u-12345678', 'u-87654321'])
    expect(items[0].examples).toBeUndefined()
    expect(items[1].examples).toEqual([{ ja: '明日会議があります。', tr: 'Ngày mai có cuộc họp.', src: 'import' }])
    expect(sanitizeState(r.state)!.items['nb-1'][1].examples![0].src).toBe('import')
    expect(sanitizeState({ books: s.books, items: { 'nb-1': [{ ref: 'x', addedAt: 1, examples: [{ ja: 'a', tr: '', src: 'zzz' }] }] } })!.items['nb-1'][0].examples![0].src).toBe('tatoeba')
    expect(addEntries(s, 'khong-co', [{ ref: 'u-1' }], 3).added).toEqual([])
  })
})
