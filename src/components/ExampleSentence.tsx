import { isMachineTranslated, type DisplayExample } from '../lib/exampleSource'
import { sentenceUrl } from '../lib/examples/tatoeba'
import { SpeakButton } from './SpeakButton'
import { t } from '../i18n'

/** Nhãn nguồn nhỏ của câu ví dụ: link "Tatoeba", "dịch máy", "EN". */
export function ExampleTags({ ex }: { ex: Pick<DisplayExample, 'tid' | 'trBy' | 'trLang' | 'tr'> }) {
  const machine = isMachineTranslated(ex)
  const en = ex.trLang === 'en' && Boolean(ex.tr)
  if (!ex.tid && !machine && !en) return null
  return (
    <span className="ml-1.5 inline-flex flex-wrap items-center gap-1.5 align-baseline text-[11px] text-muted">
      {en && <span className="rounded border border-line px-1 font-semibold tracking-wide" data-example-en-tag>EN</span>}
      {machine && <span data-example-machine>{t('exampleSentence.dichMay')}</span>}
      {ex.tid && (
        <a href={sentenceUrl(ex.tid)} target="_blank" rel="noreferrer noopener" className="hover:text-ai hover:underline" data-example-tatoeba>
          Tatoeba
        </a>
      )}
    </span>
  )
}

/** Một câu ví dụ (mặt sau thẻ, danh sách sổ tay): câu Nhật, nút nghe, bản dịch + nhãn nguồn. */
export function ExampleSentence({ ex, size = 'lg', speak = true }: { ex: DisplayExample; size?: 'lg' | 'sm'; speak?: boolean }) {
  return (
    <div data-card-example={ex.from}>
      <div className="flex items-start gap-3">
        <p lang="ja" className={`min-w-0 flex-1 font-jp leading-relaxed ${size === 'lg' ? 'text-lg' : 'text-sm'}`}>
          {ex.ja}
        </p>
        {speak && <SpeakButton text={ex.ja} label={t('common.ngheCauViDu')} size="sm" />}
      </div>
      <p className={`mt-1 text-muted ${size === 'sm' ? 'text-sm' : ''}`}>
        {ex.tr}
        <ExampleTags ex={ex} />
      </p>
    </div>
  )
}
