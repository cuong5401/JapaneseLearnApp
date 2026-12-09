import { useState } from 'react'
import { useWordExample } from '../../hooks/useWordExample'
import { useWordExamples } from '../../hooks/useWordExamples'
import { useAiSettings } from '../../lib/ai/settings'
import { audioUrl, highlight, sentenceUrl, type ExampleItem, type SearchTerms } from '../../lib/examples/tatoeba'
import { notebooks } from '../../lib/notebooks'
import { useWordExampleMap, wordExamples, type WordExample } from '../../lib/wordExamples'
import { speak, speechSupported } from '../../lib/speech'
import { showToast } from '../../lib/toast'
import type { VocabItem } from '../../types'
import { Skeleton } from '../LoadState'
import { t } from '../../i18n'

/** Chiều cao một câu (2 dòng chữ + dòng nút): skeleton và câu thật bằng nhau → không layout shift. */
const ROW = 'min-h-[7rem]'

function play(it: ExampleItem) {
  if (it.audioId) {
    const a = new Audio(audioUrl(it.audioId))
    a.play().catch(() => speak(it.ja))
  } else speak(it.ja)
}

function IconButton({ label, onClick, children, title }: { label: string; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
      className="grid size-9 shrink-0 place-items-center rounded-full border border-line bg-surface text-ai hover:bg-ai-soft pointer-coarse:size-11"
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  )
}

function Sentence({
  it: raw,
  terms,
  wordId,
  canTranslate,
  onTranslate,
  isCardExample,
  stored,
}: {
  it: ExampleItem
  terms: SearchTerms
  wordId: string
  canTranslate: boolean
  onTranslate: () => Promise<void>
  /** Câu này đang là ví dụ của thẻ (mặt sau flashcard) */
  isCardExample: boolean
  /** Câu ví dụ của từ trong kho wordExamples (dùng bản dịch máy đã có nếu cùng câu) */
  stored?: WordExample
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // Câu chỉ có tiếng Anh mà hàng đợi đã dịch máy sang tiếng Việt: hiện bản tiếng Việt đó.
  const machine = !raw.vi && stored && stored.ja === raw.ja && stored.trLang === 'vi' && stored.trBy && stored.trBy !== 'source' ? stored.tr : null
  const it: ExampleItem = machine ? { ...raw, vi: machine, viByAi: true } : raw
  const useAsExample = () => {
    wordExamples.set(wordId, {
      ja: it.ja,
      tr: it.vi ?? it.en ?? '',
      trLang: it.vi ? 'vi' : 'en',
      ...(it.vi ? { trBy: it.viByAi ? (machine ? stored!.trBy : 'gemini') : 'source' } : {}),
      src: 'user',
      ...(it.tid ? { tid: it.tid } : {}),
    })
    showToast(t('wordExamples.daLuuLamViDu'))
  }
  const save = () => {
    const book = notebooks.saveExample(wordId, { ja: it.ja, tr: it.vi ?? it.en ?? '', src: it.src, ...(it.tid ? { tid: it.tid } : {}) })
    showToast(t('wordExamples.daLuuCauVao', { name: book.name }))
  }
  const translate = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await onTranslate()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className={`flex items-start gap-2 py-2.5 ${ROW}`} data-example={it.key}>
      <div className="min-w-0 flex-1">
        <p lang="ja" className="font-jp text-lg leading-snug break-words">
          {highlight(it.ja, terms).map((seg, i) =>
            seg.hit ? (
              <mark key={i} className="bg-transparent font-bold text-beni">
                {seg.text}
              </mark>
            ) : (
              <span key={i}>{seg.text}</span>
            ),
          )}
        </p>
        {it.vi ? (
          <p className="mt-0.5 text-sm text-muted" data-example-vi>
            {it.vi}
            {it.viByAi && <span className="ml-1.5 text-xs">{machine ? t('exampleSentence.dichMay') : t('wordExamples.aiDich')}</span>}
          </p>
        ) : it.en ? (
          <p className="mt-0.5 text-sm text-muted" data-example-en>
            <span className="mr-1.5 rounded border border-line px-1 text-[10px] font-semibold tracking-wide">EN</span>
            {it.en}
            {canTranslate && (
              <button type="button" onClick={translate} disabled={busy} className="ml-2 font-medium text-ai hover:underline disabled:opacity-50">
                {busy ? t('wordExamples.dangDich') : failed ? t('wordExamples.dichLai') : t('wordExamples.dichSangTiengViet')}
              </button>
            )}
          </p>
        ) : null}
        <p className="mt-1 text-xs text-muted">
          {isCardExample && (
            <span className="mr-1.5 rounded bg-matsu-soft px-1.5 py-0.5 font-semibold text-matsu" data-card-example-badge>
              {t('wordExamples.viDuCuaThe')}
            </span>
          )}
          {it.src === 'ai' ? (
            <span className="rounded bg-kihada-soft px-1.5 py-0.5 font-semibold text-ink" data-example-ai>{t('wordExamples.aiTao')}</span>
          ) : (
            <a
              href={sentenceUrl(it.tid!)}
              target="_blank"
              rel="noreferrer noopener"
              title={`Tatoeba, CC BY 2.0 FR${ // i18n-ignore
it.owner ? `, ${it.owner}` : ''}${it.audioBy ? t('wordExamples.amThanh', { audioBy: it.audioBy }) : ''}`}
              className="py-4 hover:text-ai hover:underline"
              data-example-source
            >
              Tatoeba
            </a>
          )}
        </p>
      </div>
      {/* Lưới 2 cột: thêm nút không làm cột chữ hẹp lại (khối giữ chỗ 3 câu không đổi chiều cao). */}
      <div className="grid shrink-0 grid-cols-2 gap-1">
        {(it.audioId || speechSupported) && (
          <IconButton label={t('wordExamples.ngheCau', { ja: it.ja })} title={it.audioId ? t('wordExamples.ngheGiongThatTatoeba') : t('common.listen')} onClick={() => play(it)}>
            <path d="M11 5 6 9H3v6h3l5 4V5Z" />
            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          </IconButton>
        )}
        <IconButton label={t('wordExamples.luuCauVaoSo')} onClick={save}>
          <path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4.5L5 21V4.5a1 1 0 0 1 1-1Z" />
        </IconButton>
        {!isCardExample && (
          <IconButton label={t('wordExamples.luuLamViDu')} onClick={useAsExample}>
            <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z" />
          </IconButton>
        )}
      </div>
    </li>
  )
}

/**
 * Khối "Ví dụ" dưới nghĩa của từ (trang chi tiết và panel / sheet): câu Tatoeba (hoặc AI tạo), tô đậm từ, dịch,
 * nghe, ghi nguồn, lưu vào sổ tay. Giữ chỗ 3 câu (skeleton cùng chiều cao) để dữ liệu về không làm nhảy bố cục.
 * Mất mạng mà chưa có cache: ẩn cả khối.
 */
export function WordExamples({ item }: { item: VocabItem }) {
  const { state, shown, terms, more, translate } = useWordExamples(item)
  const ai = useAiSettings()
  const current = useWordExample(item)
  const stored = useWordExampleMap()[item.id]
  if (state.status === 'offline') return null
  const canMore = state.status === 'ready' && (state.entry.items.length > 3 || state.entry.next !== null)
  return (
    <section className="mt-5 border-t border-line pt-4" aria-labelledby={`ex-${item.id}`} data-examples data-examples-status={state.status}>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h3 id={`ex-${item.id}`} className="font-semibold">{t('common.viDu')}</h3>
        {canMore && (
          <button type="button" onClick={() => void more()} disabled={state.status === 'ready' && state.more} className="min-h-11 rounded-lg px-2.5 text-sm font-medium text-ai hover:bg-ai-soft disabled:opacity-50">
            {state.status === 'ready' && state.more ? t('wordExamples.dangTai') : t('wordExamples.viDuKhac')}
          </button>
        )}
      </div>
      {/* Luôn giữ đúng chiều cao 3 câu, kể cả khi không có câu (Tatoeba hết giờ chờ sau 6 giây): khối không co lại làm nhảy phần dưới. */}
      <ul className="min-h-[calc(21rem+2px)] divide-y divide-line" aria-live="polite" aria-busy={state.status === 'loading'}>
        {state.status === 'loading' &&
          [0, 1, 2].map((i) => (
            <li key={i} className={`py-2.5 ${ROW}`} aria-hidden>
              <Skeleton className="h-6 w-4/5" />
              <Skeleton className="mt-1.5 h-4 w-3/5" />
              <Skeleton className="mt-2 h-3 w-14" />
            </li>
          ))}
        {state.status === 'empty' && (
          <li className="grid min-h-[calc(21rem+2px)] place-items-center px-4 text-center text-sm text-muted">
            <span>{t('wordExamples.chuaTimThayVi')}<span className="mt-1 block text-xs">{t('wordExamples.moLaiKhiCo')}</span>
            </span>
          </li>
        )}
        {shown.map((it) => (
          <Sentence
            key={it.key}
            it={it}
            terms={terms}
            wordId={item.id}
            canTranslate={ai.hasKey}
            onTranslate={() => translate(it.key)}
            isCardExample={current?.ja === it.ja}
            stored={stored}
          />
        ))}
      </ul>
    </section>
  )
}
