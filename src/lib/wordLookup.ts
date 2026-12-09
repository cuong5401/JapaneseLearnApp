import { TERM_BY_ID } from '../data'
import type { VocabItem } from '../types'
import { aiWords, aiWordToVocab, isAiWordId } from './aiWords'
import { customToVocab, customVocab, isCustomWordId } from './customVocab'
import { indexById, loadFile, pathForId } from './dataStore'
import { webWords } from './webWords'

/** Tiền tố id của các bộ từ vựng trong public/data (không gồm chữ Hán, ngữ pháp, bộ thủ, cách đếm). */
const VOCAB_ID = /^(n[1-5]|cp|ono|adv)-[0-9a-f]{8}$/

/** Id là một từ vựng (dữ liệu, thuật ngữ, "Từ của tôi", từ AI gợi ý) → có thể có câu ví dụ. */
export const isVocabId = (id: string) => VOCAB_ID.test(id) || TERM_BY_ID.has(id) || isCustomWordId(id) || isAiWordId(id)

/** Dữ liệu một từ theo id, ngoài React (hàng đợi câu ví dụ). Không có / lỗi tải → null. */
export async function resolveWord(id: string): Promise<VocabItem | null> {
  const term = TERM_BY_ID.get(id)
  if (term) return term.item
  if (isCustomWordId(id)) {
    const w = customVocab.get(id)
    return w ? customToVocab(w) : null
  }
  if (isAiWordId(id)) {
    const w = aiWords.get(id) ?? webWords.get(id)
    return w ? aiWordToVocab(w) : null
  }
  if (!VOCAB_ID.test(id)) return null
  const path = pathForId(id)
  if (!path) return null
  try {
    const items = await loadFile<VocabItem[]>(path)
    return indexById(items).get(id) ?? null
  } catch {
    return null
  }
}
