import { useWordExample } from '../../hooks/useWordExample'
import { speechText } from '../../lib/speech'
import type { VocabItem } from '../../types'
import { ExampleSentence } from '../ExampleSentence'
import { SpeakButton } from '../SpeakButton'
import { WordHead, WordMeta } from '../VocabBits'
import { t } from '../../i18n'

/**
 * Hai mặt của thẻ từ vựng (flashcard, sổ tay, Ôn tập).
 * Mặt trước: chỉ chữ (không cách đọc, không Hán Việt; từ chỉ có kana thì là kana). Mặt sau: cách đọc, nghĩa, câu ví dụ
 * (dữ liệu → sổ tay → kho wordExamples, xem `exampleSource.ts`). Mặt đang khuất bị `inert` + `aria-hidden`: trình đọc
 * màn hình / phím Tab không lộ cách đọc khi chưa lật.
 */
export function CardFaces({ item, flipped }: { item: VocabItem; flipped: boolean }) {
  const ex = useWordExample(item)
  return (
    <div className="flip h-full">
      <div className={`flip-inner grid h-full ${flipped ? 'is-flipped' : ''}`}>
        <div
          className="@container flip-face col-start-1 row-start-1 flex flex-col items-center justify-center rounded-2xl border border-line bg-surface p-6"
          data-card-front
          inert={flipped}
          aria-hidden={flipped || undefined}
        >
          <WordHead item={item} showReading={false} showHanViet={false} className="text-[clamp(2rem,13cqw,3.75rem)]" />
          <p data-flip-hint className="mt-8 text-sm text-muted">{t('vocabCardFaces.chamDeLatThe')}</p>
        </div>
        <div
          className="flip-face flip-back col-start-1 row-start-1 flex flex-col overflow-y-auto overscroll-contain rounded-2xl border border-ai bg-surface p-6"
          data-card-back
          inert={!flipped}
          aria-hidden={!flipped || undefined}
        >
          <div className="flex items-start justify-between gap-4 pr-9">
            <WordHead item={item} className="text-3xl" align="left" />
            <SpeakButton text={speechText(item)} />
          </div>
          <p className="mt-4 text-2xl font-semibold">{item.meaning}</p>
          <div className="mt-3">
            <WordMeta item={item} compact />
          </div>
          {ex && (
            <div className="mt-auto border-t border-line pt-4">
              <ExampleSentence ex={ex} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
