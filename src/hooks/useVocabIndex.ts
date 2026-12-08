import { useMemo } from 'react'
import { TERM_INFO, VOCAB_DECK_INFO, getTerms } from '../data'
import { buildVocabIndex, type VocabIndex, type VocabSource } from '../lib/topicWords'
import { TERM_CATEGORIES, VOCAB_DECKS, type VocabItem } from '../types'
import { useFiles } from './useData'

const VOCAB_PATHS = VOCAB_DECKS.map((k) => VOCAB_DECK_INFO[k].path)

/**
 * Chỉ mục dữ liệu Kotonoha (từ vựng N5–N1, từ ghép, từ láy, phó từ, thuật ngữ) để đối chiếu từ người dùng đưa vào
 * (Tạo sổ theo chủ đề bằng AI, Nhập từ vựng). null khi chưa tải xong.
 */
export function useVocabIndex(): VocabIndex | null {
  const files = useFiles(VOCAB_PATHS)
  const ready = files.status === 'ready'
  const loaded = files.data.filter(Boolean).length
  return useMemo(() => {
    if (!ready) return null
    const sources: VocabSource[] = VOCAB_DECKS.map((k, i) => ({ items: (files.data[i] as VocabItem[] | undefined) ?? [], label: VOCAB_DECK_INFO[k].level ?? VOCAB_DECK_INFO[k].name }))
    for (const c of TERM_CATEGORIES) sources.push({ items: getTerms(c), label: TERM_INFO[c].name })
    return buildVocabIndex(sources)
    // files.data là mảng mới mỗi lần render; số file đã tải đủ để biết khi nào dựng lại.
  }, [ready, loaded]) // eslint-disable-line react-hooks/exhaustive-deps
}
