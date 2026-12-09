import type { VocabItem } from '../types'
import type { NotebookState, SavedExample } from './notebooks'
import type { ExampleTrBy, ExampleTrLang, WordExample } from './wordExamples'

/**
 * Câu ví dụ hiển thị cho một từ (mặt sau thẻ, danh sách sổ tay), theo thứ tự nguồn:
 *   0. câu người dùng chọn "Lưu làm ví dụ" ở chi tiết từ (kho wordExamples, src 'user') — lựa chọn rõ ràng, thắng tất cả
 *   1. ví dụ có sẵn trong dữ liệu (`item.example`, gồm cả câu của "Từ của tôi")
 *   2. câu đầu tiên đã lưu kèm từ trong sổ tay (`SavedExample`, tìm ở mọi sổ)
 *   3. kho `wordExamples` (tự tìm trên mạng / "Lưu làm ví dụ")
 * Chỉ tìm trên mạng khi cả ba đều không có (`exampleQueue`).
 */
export interface DisplayExample {
  ja: string
  tr: string
  trLang: ExampleTrLang
  trBy?: ExampleTrBy
  /** Id câu Tatoeba (ghi nguồn) */
  tid?: number
  from: 'data' | 'notebook' | 'store'
}

/** Câu đầu tiên lưu kèm từ trong sổ tay (theo thứ tự sổ). */
export function savedExampleOf(nb: NotebookState, ref: string): SavedExample | undefined {
  for (const b of nb.books) {
    const ex = nb.items[b.id]?.find((it) => it.ref === ref)?.examples?.[0]
    if (ex) return ex
  }
  return undefined
}

const fromStore = (stored: WordExample): DisplayExample => ({
  ja: stored.ja,
  tr: stored.tr,
  trLang: stored.trLang,
  ...(stored.trBy ? { trBy: stored.trBy } : {}),
  ...(stored.tid ? { tid: stored.tid } : {}),
  from: 'store',
})

export function pickExample(item: Pick<VocabItem, 'example'>, saved: SavedExample | undefined, stored: WordExample | undefined): DisplayExample | null {
  if (stored?.src === 'user') return fromStore(stored)
  if (item.example?.ja) return { ja: item.example.ja, tr: item.example.vi ?? '', trLang: 'vi', from: 'data' }
  if (saved) return { ja: saved.ja, tr: saved.tr, trLang: 'vi', ...(saved.tid ? { tid: saved.tid } : {}), from: 'notebook' }
  if (stored) return fromStore(stored)
  return null
}

/** Từ này đã có câu ví dụ từ một nguồn nào đó (không cần tìm trên mạng). */
export const hasExample = (item: Pick<VocabItem, 'example'>, saved: SavedExample | undefined, stored: WordExample | undefined) =>
  pickExample(item, saved, stored) !== null

/** Bản dịch do máy dịch (gắn nhãn nhỏ "dịch máy"). */
export const isMachineTranslated = (ex: Pick<DisplayExample, 'trBy'>) => ex.trBy === 'gemini' || ex.trBy === 'mymemory'
