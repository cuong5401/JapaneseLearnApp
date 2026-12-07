import { describe, expect, it } from 'vitest'
import type { VocabItem } from '../types'
import { buildVocabIndex, checkWord, createItemReader, isKanaReading, matchWord, mergeWords, wordKey } from './topicWords'

const v = (id: string, word: string, reading: string, extra: Partial<VocabItem> = {}): VocabItem => ({ id, word, reading, meaning: 'x', ...extra })

describe('createItemReader: đọc dần luồng JSON', () => {
  it('trả từng object khi đóng ngoặc, kể cả bị cắt giữa chuỗi / ngoặc trong chuỗi', () => {
    const text = JSON.stringify({ words: [{ word: 'a', meaning: 'có } và { trong "chuỗi"' }, { word: 'b', example: { ja: '[x]', vi: 'y' } }] })
    const r = createItemReader()
    const got: unknown[] = []
    for (let i = 0; i < text.length; i += 7) got.push(...r.push(text.slice(i, i + 7)))
    expect(got).toEqual([
      { word: 'a', meaning: 'có } và { trong "chuỗi"' },
      { word: 'b', example: { ja: '[x]', vi: 'y' } },
    ])
    expect(r.done).toBe(true)
    expect(r.validJson()).toBe(true)
  })
  it('mảng trần, bọc ```json', () => {
    const r = createItemReader()
    expect(r.push('```json\n[{"word":"a"},')).toEqual([{ word: 'a' }])
    expect(r.push('{"word":"b"}]\n```')).toEqual([{ word: 'b' }])
    expect(r.validJson()).toBe(true)
  })
  it('JSON bị cắt: giữ mục đã đủ, validJson false', () => {
    const r = createItemReader()
    expect(r.push('{"words":[{"word":"a"},{"word":"b')).toEqual([{ word: 'a' }])
    expect(r.done).toBe(false)
    expect(r.validJson()).toBe(false)
  })
})

describe('checkWord', () => {
  it('cách đọc phải toàn hiragana / katakana', () => {
    expect(isKanaReading('ちゅうもん')).toBe(true)
    expect(isKanaReading('メニュー')).toBe(true)
    expect(isKanaReading('chuumon')).toBe(false)
    expect(isKanaReading('注文')).toBe(false)
    expect(checkWord({ word: 'レストラン', reading: 'resutoran', meaning: 'nhà hàng' })).toBeNull()
    expect(checkWord({ word: '注文', reading: 'ちゅう もん', meaning: 'gọi món', pos: 'noun', level: 'N4', hanViet: 'CHÚ VĂN', example: { ja: '', vi: '' } })).toEqual({
      word: '注文',
      reading: 'ちゅうもん',
      meaning: 'gọi món',
      hanViet: 'CHÚ VĂN',
      pos: 'noun',
      level: 'N4',
    })
  })
  it('thiếu chữ / nghĩa → null; từ toàn kana thiếu cách đọc → lấy chính nó; pos lạ → other', () => {
    expect(checkWord({ word: '', reading: 'あ', meaning: 'x' })).toBeNull()
    expect(checkWord({ word: '水', reading: 'みず', meaning: '' })).toBeNull()
    expect(checkWord({ word: 'メニュー', reading: '', meaning: 'thực đơn', pos: 'abc' })).toMatchObject({ reading: 'メニュー', pos: 'other' })
  })
})

describe('mergeWords: lọc trùng', () => {
  it('trùng chữ + cách đọc (katakana = hiragana) bị bỏ, khác cách đọc thì giữ', () => {
    const a = [{ word: '水', reading: 'みず' }]
    const out = mergeWords(a, [
      { word: '水', reading: 'ミズ' },
      { word: '水', reading: 'すい' },
      { word: '茶', reading: 'ちゃ' },
      { word: '茶', reading: 'ちゃ' },
    ])
    expect(out.map(wordKey)).toEqual(['水|みず', '水|すい', '茶|ちゃ'])
  })
})

describe('matchWord: đối chiếu dữ liệu Kotonoha', () => {
  const index = buildVocabIndex([
    { label: 'N5', items: [v('n5-1', '水', 'みず'), v('n5-2', '探す', 'さがす', { alt: ['捜す'] }), v('n5-3', '会う', 'あう', { readingAlt: ['あいます'] })] },
    { label: 'N4', items: [v('n4-1', '月', 'げつ。すい。きん', { alt: ['水', '金'] }), v('n4-2', 'お茶', '')] },
  ])
  it('có: cùng chữ + cách đọc, ưu tiên nguồn đứng trước', () => {
    expect(matchWord(index, { word: '水', reading: 'みず' })).toMatchObject({ item: { id: 'n5-1' }, label: 'N5' })
  })
  it('alt (cách viết khác) và readingAlt, cách đọc gộp nhiều âm', () => {
    expect(matchWord(index, { word: '捜す', reading: 'さがす' })?.item.id).toBe('n5-2')
    expect(matchWord(index, { word: '会う', reading: 'あいます' })?.item.id).toBe('n5-3')
    expect(matchWord(index, { word: '水', reading: 'すい' })?.item.id).toBe('n4-1')
  })
  it('katakana = hiragana; dữ liệu thiếu cách đọc thì chỉ so chữ', () => {
    expect(matchWord(index, { word: '水', reading: 'ミズ' })?.item.id).toBe('n5-1')
    expect(matchWord(index, { word: 'お茶', reading: 'おちゃ' })?.item.id).toBe('n4-2')
  })
  it('không có: chữ khác, hoặc cùng chữ khác cách đọc', () => {
    expect(matchWord(index, { word: '割り勘', reading: 'わりかん' })).toBeNull()
    expect(matchWord(index, { word: '探す', reading: 'たんす' })).toBeNull()
  })
})
