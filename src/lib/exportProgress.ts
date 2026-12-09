import { aiWords } from './aiWords'
import { backupFileName, createBackup } from './backup'
import { customVocab } from './customVocab'
import { grammarChecked } from './grammarChecked'
import { kanaProgress } from './kanaProgress'
import { notebooks } from './notebooks'
import { progress } from './progress'
import { reviewLog } from './reviewLog'
import { getLessonSize } from './settings'
import { srsSettings } from './srsSettings'
import { wordExamples } from './wordExamples'
import { getLocale } from '../i18n'

/** Tải file .json tiến độ hiện tại (Xuất tiến độ; nút "Xuất tiến độ ra file trước" khi nhập mã đồng bộ). Trả số thẻ / kana. */
export function downloadProgressFile(): { total: number; kana: number } {
  const cards = progress.getSnapshot()
  const kana = kanaProgress.getSnapshot()
  const backup = createBackup(cards, getLessonSize(), kana, new Date(), notebooks.getSnapshot(), grammarChecked.getSnapshot(), aiWords.getSnapshot(), {
    reviewLog: reviewLog.packed(),
    srsSettings: srsSettings.getSnapshot(),
    locale: getLocale(),
    customWords: customVocab.getSnapshot(),
    wordExamples: wordExamples.getSnapshot(),
  })
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = backupFileName()
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { total: Object.keys(cards).length, kana: Object.keys(kana).length }
}
