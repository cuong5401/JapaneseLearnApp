import { describe, expect, it } from 'vitest'
import { FORMAT_INSTRUCTIONS, MAX_IMPORT, formatInstructions, parseVocabText } from './vocabImport'

describe('parseVocabText', () => {
  it('đọc đủ 4 phần và 3 phần, bỏ khoảng trắng hai bên', () => {
    const r = parseVocabText('会議 | かいぎ | cuộc họp | hội nghị\n  締め切り|しめきり|hạn chót  ')
    expect(r.entries).toEqual([
      { line: 1, word: '会議', reading: 'かいぎ', meaning: 'cuộc họp', hanViet: 'hội nghị', examples: [] },
      { line: 2, word: '締め切り', reading: 'しめきり', meaning: 'hạn chót', hanViet: '', examples: [] },
    ])
    expect(r.ignored).toBe(0)
    expect(r.title).toBeUndefined()
  })

  it('chấp nhận ｜ toàn góc', () => {
    const r = parseVocabText('会議｜かいぎ｜cuộc họp｜hội nghị')
    expect(r.entries[0]).toMatchObject({ word: '会議', reading: 'かいぎ', meaning: 'cuộc họp', hanViet: 'hội nghị' })
    expect(r.entries[0].error).toBeUndefined()
  })

  it('thiếu phần bắt buộc → lỗi missing; từ toàn kana thiếu cách đọc thì lấy chính nó', () => {
    const r = parseVocabText('会議 | かいぎ\n会議 | | cuộc họp\nコーヒー | | cà phê')
    expect(r.entries.map((e) => e.error)).toEqual(['missing', 'missing', undefined])
    expect(r.entries[2].reading).toBe('コーヒー')
  })

  it('cách đọc không phải kana → lỗi reading', () => {
    const r = parseVocabText('会議 | kaigi | cuộc họp\n会議 | 会ぎ | cuộc họp\n会議 | かい ぎ | cuộc họp')
    expect(r.entries.map((e) => e.error)).toEqual(['reading', 'reading', undefined])
    expect(r.entries[2].reading).toBe('かいぎ')
  })

  it('quá dài → lỗi tooLong', () => {
    const r = parseVocabText(`会議 | かいぎ | ${'x'.repeat(301)}\n会 | かい | ok\n> ${'あ'.repeat(301)} | dịch`)
    expect(r.entries.map((e) => e.error)).toEqual(['tooLong', 'tooLong'])
  })

  it('dòng > gắn câu ví dụ vào từ ngay trên, dịch tùy chọn', () => {
    const r = parseVocabText('会議 | かいぎ | cuộc họp\n> 明日会議があります。 | Ngày mai có cuộc họp.\n> 会議は長い。\n締め切り | しめきり | hạn chót')
    expect(r.entries[0].examples).toEqual([
      { ja: '明日会議があります。', tr: 'Ngày mai có cuộc họp.' },
      { ja: '会議は長い。', tr: '' },
    ])
    expect(r.entries[1].examples).toEqual([])
  })

  it('dòng > mồ côi (đầu văn bản, sau lời dẫn, sau mục lỗi) bị bỏ, không lỗi', () => {
    const r = parseVocabText('> 孤立した文。 | câu lẻ\nĐây là danh sách:\n> câu | x\n会議 | kaigi | cuộc họp\n> 文。 | câu')
    expect(r.entries).toHaveLength(1)
    expect(r.entries[0].examples).toEqual([])
    expect(r.ignored).toBe(4)
  })

  it('dòng # đầu tiên là tên sổ', () => {
    const r = parseVocabText('# Công việc văn phòng\n会議 | かいぎ | cuộc họp\n## Phần 2\n締め切り | しめきり | hạn chót')
    expect(r.title).toBe('Công việc văn phòng')
    expect(r.entries).toHaveLength(2)
    expect(r.ignored).toBe(1)
  })

  it('bỏ lời dẫn AI, khối ```, BOM, CRLF', () => {
    const text = '\uFEFFĐây là danh sách từ vựng bạn yêu cầu:\r\n```text\r\n# Văn phòng\r\n会議 | かいぎ | cuộc họp | hội nghị\r\n```\r\n\r\nChúc bạn học tốt!'
    const r = parseVocabText(text)
    expect(r.title).toBe('Văn phòng')
    expect(r.entries).toHaveLength(1)
    expect(r.entries[0]).toMatchObject({ line: 4, word: '会議', hanViet: 'hội nghị' })
    expect(r.ignored).toBe(4)
  })

  it('trùng chữ + cách đọc (katakana = hiragana) → duplicate', () => {
    const r = parseVocabText('会議 | かいぎ | cuộc họp\n会議 | カイギ | hội nghị\n会議 | えぎ | khác')
    expect(r.entries.map((e) => e.error)).toEqual([undefined, 'duplicate', undefined])
  })

  it(`quá ${MAX_IMPORT} từ → lỗi limit từ mục thứ ${MAX_IMPORT + 1}`, () => {
    const kana = 'あいうえおかきくけこさしすせそたちつてと'
    const lines: string[] = []
    for (let i = 0; lines.length < MAX_IMPORT + 3; i++) lines.push(`${kana[i % 20]}${kana[Math.floor(i / 20) % 20]}${kana[Math.floor(i / 400)]} | | nghĩa ${i}`)
    const r = parseVocabText(lines.join('\n'))
    expect(r.entries.filter((e) => !e.error)).toHaveLength(MAX_IMPORT)
    expect(r.entries.slice(MAX_IMPORT).map((e) => e.error)).toEqual(['limit', 'limit', 'limit'])
  })

  it('văn bản mẫu trong hướng dẫn đọc được', () => {
    for (const text of Object.values(FORMAT_INSTRUCTIONS)) {
      const sample = text.slice(text.lastIndexOf('#'))
      const r = parseVocabText(sample)
      expect(r.title).toBe('Công việc văn phòng')
      expect(r.entries.map((e) => [e.word, e.error, e.examples.length])).toEqual([
        ['会議', undefined, 1],
        ['締め切り', undefined, 0],
      ])
    }
    expect(formatInstructions('vi')).toBe(FORMAT_INSTRUCTIONS.vi)
  })
})
