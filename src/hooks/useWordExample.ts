import { pickExample, savedExampleOf, type DisplayExample } from '../lib/exampleSource'
import { useNotebooks } from '../lib/notebooks'
import { useWordExampleMap } from '../lib/wordExamples'
import type { VocabItem } from '../types'

/** Câu ví dụ hiển thị cho một từ (dữ liệu → sổ tay → kho wordExamples); chưa có thì null. */
export function useWordExample(item: Pick<VocabItem, 'id' | 'example'>): DisplayExample | null {
  const nb = useNotebooks()
  const map = useWordExampleMap()
  return pickExample(item, savedExampleOf(nb, item.id), map[item.id])
}
