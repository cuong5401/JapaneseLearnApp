import { aiWords } from '../aiWords'
import { customVocab } from '../customVocab'
import { grammarChecked } from '../grammarChecked'
import { kanaProgress } from '../kanaProgress'
import { initialState, notebooks } from '../notebooks'
import { progress } from '../progress'
import { emptyLog, pack, reviewLog } from '../reviewLog'
import { getLessonSize, setLessonSize, subscribeLessonSize } from '../settings'
import { SRS_DEFAULTS, srsSettings } from '../srsSettings'
import { wordExamples } from '../wordExamples'
import type { Domain, LearningSnapshot } from './items'

/** Cầu nối giữa đồng bộ và các store dữ liệu học (tiêm bản giả trong test). */
export interface StoreBridge {
  read(): LearningSnapshot
  write(part: Partial<LearningSnapshot>): void
  /** Báo domain nào vừa đổi */
  subscribe(cb: (d: Domain) => void): () => void
  /** Xóa toàn bộ dữ liệu học trên máy (khi nhập mã đồng bộ và đồng ý ghi đè) */
  clear(): void
}

export function readLearning(): LearningSnapshot {
  return {
    cards: progress.getSnapshot(),
    log: reviewLog.getSnapshot(),
    notebooks: notebooks.getSnapshot(),
    custom: customVocab.getSnapshot(),
    ai: aiWords.getSnapshot(),
    checked: grammarChecked.getSnapshot(),
    kana: kanaProgress.getSnapshot(),
    srsSettings: srsSettings.getSnapshot(),
    lessonSize: getLessonSize(),
    examples: wordExamples.getSnapshot(),
  }
}

/** Máy này có dữ liệu học chưa (để hỏi trước khi ghi đè bằng dữ liệu đồng bộ). */
export function hasLearningData(s: LearningSnapshot = readLearning()): boolean {
  return (
    Object.keys(s.cards).length > 0 ||
    s.log.length > 0 ||
    Object.values(s.notebooks.items).some((list) => list.length > 0) ||
    s.notebooks.books.length > 1 ||
    Object.keys(s.custom).length + Object.keys(s.ai).length + Object.keys(s.checked).length + Object.keys(s.kana).length + Object.keys(s.examples).length > 0
  )
}

export const liveStores: StoreBridge = {
  read: readLearning,
  write(p) {
    if (p.cards) progress.importCards(p.cards)
    if (p.log) reviewLog.replace(pack(p.log))
    if (p.notebooks) notebooks.replace(p.notebooks.books.length ? p.notebooks : initialState(Date.now()))
    if (p.custom) customVocab.replace(p.custom)
    if (p.ai) aiWords.replace(p.ai)
    if (p.checked) grammarChecked.replace(p.checked)
    if (p.kana) kanaProgress.replace(p.kana)
    if (p.examples) wordExamples.replace(p.examples)
    if (p.srsSettings) srsSettings.replace(p.srsSettings)
    if (p.lessonSize && p.lessonSize !== getLessonSize()) setLessonSize(p.lessonSize)
  },
  subscribe(cb) {
    const subs = [
      progress.subscribe(() => cb('srs')),
      reviewLog.subscribe(() => cb('log')),
      notebooks.subscribe(() => cb('nb')),
      customVocab.subscribe(() => cb('cw')),
      aiWords.subscribe(() => cb('aw')),
      grammarChecked.subscribe(() => cb('gc')),
      kanaProgress.subscribe(() => cb('kana')),
      wordExamples.subscribe(() => cb('wx')),
      srsSettings.subscribe(() => cb('set')),
      subscribeLessonSize(() => cb('set')),
    ]
    return () => subs.forEach((u) => u())
  },
  clear() {
    progress.importCards({})
    reviewLog.replace(emptyLog())
    kanaProgress.replace({})
    wordExamples.replace({})
    notebooks.replace({ ...initialState(Date.now()) })
    grammarChecked.replace({})
    aiWords.replace({})
    customVocab.replace({})
    srsSettings.replace(SRS_DEFAULTS)
    setLessonSize(20)
  },
}
