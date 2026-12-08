import { useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/PageHeader'
import { Button, ButtonLink } from '../components/Pressable'
import { Segmented } from '../components/Segmented'
import { TargetPicker, type Target } from '../components/notebook/TargetPicker'
import { useVocabIndex } from '../hooks/useVocabIndex'
import { customVocab, customWordId, useCustomWords } from '../lib/customVocab'
import { notebooks, useNotebooks, type SavedExample } from '../lib/notebooks'
import { showToast } from '../lib/toast'
import { matchWord } from '../lib/topicWords'
import { MAX_IMPORT, formatInstructions, parseVocabText, type ImportError, type ParsedEntry } from '../lib/vocabImport'
import { t, useLocale } from '../i18n'

/**
 * Nhập từ vựng (`/notebooks/import`): dán văn bản / chọn file .txt theo định dạng của `src/lib/vocabImport.ts`
 * → xem trước (Có sẵn trong Kotonoha / Đã có trong Từ của tôi / Mới / Lỗi) → lưu vào sổ tay.
 * Chỉ dùng hàm store (customVocab, notebooks) → thay đổi tự đi qua đồng bộ và Xuất / Nhập tiến độ.
 */

const DRAFT_KEY = 'jla:vocab-import'
const MAX_FILE_BYTES = 1024 * 1024

const readDraft = () => {
  try {
    return sessionStorage.getItem(DRAFT_KEY) ?? ''
  } catch {
    return ''
  }
}
const writeDraft = (text: string) => {
  try {
    if (text) sessionStorage.setItem(DRAFT_KEY, text)
    else sessionStorage.removeItem(DRAFT_KEY)
  } catch {
    /* hết chỗ / chế độ riêng tư: bỏ qua */
  }
}

const ERROR_TEXT: Record<ImportError, () => string> = {
  missing: () => t('vocabImport.loiThieu'),
  reading: () => t('vocabImport.loiCachDoc'),
  tooLong: () => t('vocabImport.loiQuaDai'),
  duplicate: () => t('vocabImport.loiTrung'),
  limit: () => t('vocabImport.loiGioiHan', { n: MAX_IMPORT }),
}

type Status = { kind: 'error' } | { kind: 'pending' } | { kind: 'kotonoha'; id: string; label: string } | { kind: 'mine'; id: string } | { kind: 'new'; id: string }

interface Done {
  bookId: string
  name: string
  created: number
  existing: number
  skipped: number
}

const BTN_OUTLINE = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border-2 border-ai px-4 font-semibold text-ai hover:bg-ai-soft disabled:opacity-40'
const BTN_PRIMARY = 'min-h-11 rounded-lg bg-ai px-5 font-semibold text-on-ai hover:opacity-90 disabled:opacity-40'

function Instructions() {
  const locale = useLocale()
  const text = formatInstructions(locale)
  const pre = useRef<HTMLPreElement>(null)
  const copy = () => {
    const selectText = () => {
      const el = pre.current
      const sel = window.getSelection()
      if (!el || !sel) return
      const range = document.createRange()
      range.selectNodeContents(el)
      sel.removeAllRanges()
      sel.addRange(range)
    }
    if (!navigator.clipboard) {
      selectText()
      showToast(t('vocabImport.khongSaoChepDuoc'))
      return
    }
    navigator.clipboard.writeText(text).then(
      () => showToast(t('vocabImport.daSaoChep')),
      () => {
        selectText()
        showToast(t('vocabImport.khongSaoChepDuoc'))
      },
    )
  }
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5" data-import-instructions>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-semibold">{t('vocabImport.huongDanAi')}</h2>
        <button type="button" onClick={copy} data-copy-instructions className={`${BTN_OUTLINE} ml-auto`}>
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M5 15V6a2 2 0 0 1 2-2h9" />
          </svg>
          {t('vocabImport.saoChep')}
        </button>
      </div>
      <p className="mt-1 text-sm text-muted">{t('vocabImport.moTaHuongDan')}</p>
      <pre
        ref={pre}
        tabIndex={0}
        className="mt-3 max-h-40 overflow-auto overscroll-contain rounded-xl border border-line bg-sunken p-3 font-sans text-xs leading-relaxed whitespace-pre-wrap text-ink"
      >
        {text}
      </pre>
    </section>
  )
}

export function VocabImport() {
  const nb = useNotebooks()
  const custom = useCustomWords()
  const index = useVocabIndex()

  const [text, setText] = useState(readDraft)
  const [step, setStep] = useState<'edit' | 'preview' | 'done'>('edit')
  const [parsed, setParsed] = useState<ReturnType<typeof parseVocabText> | null>(null)
  /** Mục bỏ tick (theo số dòng) */
  const [unchecked, setUnchecked] = useState<Set<number>>(new Set())
  /** Mục "Đã có trong Từ của tôi" chọn Cập nhật (theo số dòng) */
  const [update, setUpdate] = useState<Set<number>>(new Set())
  const [target, setTarget] = useState<Target>({ kind: 'new', name: '', color: 'ai' })
  const [fileError, setFileError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => writeDraft(text), [text])

  const targetBookId = target.kind === 'book' ? target.id : null
  const inBook = useMemo(() => new Set((targetBookId ? nb.items[targetBookId] : undefined)?.map((it) => it.ref) ?? []), [nb.items, targetBookId])

  const statusOf = (e: ParsedEntry): Status => {
    if (e.error) return { kind: 'error' }
    if (!index) return { kind: 'pending' }
    const m = matchWord(index, e)
    if (m) return { kind: 'kotonoha', id: m.item.id, label: m.label }
    const id = customWordId(e.word, e.reading)
    return custom[id] ? { kind: 'mine', id } : { kind: 'new', id }
  }
  const rows = (parsed?.entries ?? []).map((entry) => {
    const status = statusOf(entry)
    const id = 'id' in status ? status.id : null
    const already = id !== null && inBook.has(id)
    const selectable = id !== null && !already
    return { entry, status, id, already, selectable, checked: selectable && !unchecked.has(entry.line) }
  })
  const chosen = rows.filter((r) => r.checked)
  const selectableCount = rows.filter((r) => r.selectable).length

  const preview = () => {
    const r = parseVocabText(text)
    setParsed(r)
    if (!r.entries.length) return
    setUnchecked(new Set())
    setUpdate(new Set())
    setTarget((cur) => (cur.kind === 'new' ? { ...cur, name: r.title ?? '' } : cur))
    setStep('preview')
  }

  const pickFile = async (file: File | undefined) => {
    setFileError(null)
    if (!file) return
    if (file.size > MAX_FILE_BYTES) {
      setFileError(t('vocabImport.fileQuaLon'))
      return
    }
    try {
      setText(await file.text())
      setParsed(null)
    } catch {
      setFileError(t('vocabImport.khongDocDuocFile'))
    }
  }

  const toggle = (set: Set<number>, line: number, on: boolean) => {
    const next = new Set(set)
    if (on) next.add(line)
    else next.delete(line)
    return next
  }
  const setAll = (checked: boolean) => setUnchecked(checked ? new Set() : new Set(rows.filter((r) => r.selectable).map((r) => r.entry.line)))

  const runImport = () => {
    if (!parsed || !chosen.length) return
    const title = parsed.title ?? ''
    const fresh = chosen.filter((r) => r.status.kind === 'new')
    if (fresh.length) {
      customVocab.saveMany(
        fresh.map(({ entry: e }) => ({
          word: e.word,
          reading: e.reading,
          meaning: e.meaning,
          hanViet: e.hanViet,
          src: 'import' as const,
          ...(title ? { topic: title } : {}),
          ...(e.examples[0] ? { example: { ja: e.examples[0].ja, vi: e.examples[0].tr } } : {}),
        })),
      )
    }
    for (const { entry: e, status } of chosen) {
      if (status.kind !== 'mine' || !update.has(e.line)) continue
      customVocab.update(status.id, {
        meaning: e.meaning,
        hanViet: e.hanViet,
        src: 'import',
        ...(e.examples[0] ? { example: { ja: e.examples[0].ja, vi: e.examples[0].tr } } : {}),
      })
    }
    const bookId = target.kind === 'book' ? target.id : notebooks.create(target.name.trim() || title || t('vocabImport.tenMacDinh'), target.color)
    const added = notebooks.addEntries(
      bookId,
      chosen.map(({ entry: e, id }) => ({ ref: id!, examples: e.examples.map((x): SavedExample => ({ ja: x.ja, tr: x.tr, src: 'import' })) })),
    )
    const addedSet = new Set(added)
    const created = fresh.filter((r) => addedSet.has(r.id!)).length
    setDone({
      bookId,
      name: notebooks.getSnapshot().books.find((b) => b.id === bookId)?.name ?? '',
      created,
      existing: added.length - created,
      skipped: parsed.entries.length - added.length,
    })
    setText('')
    setParsed(null)
    setStep('done')
  }

  const restart = () => {
    setDone(null)
    setTarget({ kind: 'new', name: '', color: 'ai' })
    setStep('edit')
  }

  return (
    <div className="mx-auto max-w-[880px]" data-import-page>
      <PageHeader title={t('vocabImport.tieuDe')} />

      {step === 'done' && done && (
        <section className="rounded-2xl border border-line bg-surface p-5" data-import-done role="status">
          <p className="text-lg font-semibold">{t('vocabImport.xong', { name: done.name })}</p>
          <p className="mt-1 text-muted tabular-nums" data-import-summary>
            {t('vocabImport.tomTat', { created: done.created, existing: done.existing, skipped: done.skipped })}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <ButtonLink to={`/notebooks/${done.bookId}`} className={`${BTN_PRIMARY} inline-flex items-center`}>
              {t('vocabImport.moSoTay')}
            </ButtonLink>
            <button type="button" onClick={restart} className={BTN_OUTLINE}>
              {t('vocabImport.nhapTiep')}
            </button>
          </div>
        </section>
      )}

      {step === 'edit' && (
        <>
          <Instructions />
          <section className="mt-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <label htmlFor="import-text" className="block font-semibold">
              {t('vocabImport.oDan')}
            </label>
            <textarea
              id="import-text"
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setParsed(null)
              }}
              placeholder={t('vocabImport.goiYDan')}
              spellCheck={false}
              rows={12}
              className="mt-2 block min-h-60 w-full resize-y rounded-xl border-2 border-line bg-paper p-3 font-mono text-sm leading-relaxed outline-none focus:border-ai pointer-coarse:text-base"
            />
            {fileError && (
              <p role="alert" className="mt-2 text-sm font-medium text-beni">
                {fileError}
              </p>
            )}
            {parsed && parsed.entries.length === 0 && (
              <p role="alert" className="mt-2 text-sm font-medium text-beni">
                {t('vocabImport.khongCoTu')}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                ref={fileInput}
                type="file"
                accept=".txt,text/plain"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                data-import-file
                onChange={(e) => {
                  void pickFile(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <button type="button" onClick={() => fileInput.current?.click()} className={BTN_OUTLINE}>
                {t('vocabImport.chonFile')}
              </button>
              <Button onClick={preview} disabled={!text.trim()} className={`${BTN_PRIMARY} sm:ml-auto`} data-import-preview>
                {t('vocabImport.xemTruoc')}
              </Button>
            </div>
          </section>
        </>
      )}

      {step === 'preview' && parsed && parsed.entries.length > 0 && (
        <section aria-label={t('vocabImport.xemTruoc')} data-import-preview-list>
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <button type="button" onClick={() => setStep('edit')} className={BTN_OUTLINE}>
              ‹ {t('vocabImport.suaVanBan')}
            </button>
            <p className="font-semibold tabular-nums" data-selected-count>
              {t('topicNotebook.daChon', { n: chosen.length, total: parsed.entries.length })}
            </p>
            <span className="flex gap-1 sm:ml-auto">
              <button type="button" onClick={() => setAll(true)} disabled={!selectableCount} className="min-h-11 rounded-lg px-2 text-sm font-medium text-ai hover:bg-ai-soft">
                {t('topicNotebook.chonTatCa')}
              </button>
              <button type="button" onClick={() => setAll(false)} disabled={!selectableCount} className="min-h-11 rounded-lg px-2 text-sm font-medium text-muted hover:bg-sunken hover:text-ink">
                {t('topicNotebook.boChonTatCa')}
              </button>
            </span>
          </div>
          {parsed.ignored > 0 && <p className="mb-3 text-sm text-muted">{t('vocabImport.boQuaDong', { n: parsed.ignored })}</p>}

          <div className="rounded-2xl border border-line bg-surface">
            <div aria-hidden className="hidden border-b border-line px-3 py-2 text-xs font-semibold text-muted md:flex md:gap-3">
              <span className="w-11 shrink-0" />
              <span className="grid flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)] gap-3">
                <span>{t('vocabImport.cotTu')}</span>
                <span>{t('vocabImport.cotCachDoc')}</span>
                <span>{t('vocabImport.cotNghia')}</span>
                <span>{t('vocabImport.cotHanViet')}</span>
                <span>{t('vocabImport.cotTrangThai')}</span>
              </span>
            </div>
            <ul className="divide-y divide-line">
              {rows.map(({ entry: e, status, already, selectable, checked }) => (
                <li key={e.line} className="flex items-start gap-3 px-3 py-2" data-import-row={e.word} data-status={status.kind} data-checked={checked ? 'true' : undefined}>
                  <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!selectable}
                      onChange={(ev) => setUnchecked((s) => toggle(s, e.line, !ev.target.checked))}
                      aria-label={t('topicNotebook.chonTu', { word: e.word || `#${e.line}` })}
                      className="size-5 accent-[var(--ai)]"
                    />
                  </label>
                  <div className="min-w-0 flex-1 py-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)] md:items-start md:gap-3">
                      <span lang="ja" className="order-1 font-jp text-lg font-semibold break-words md:text-base">
                        {e.word || '—'}
                      </span>
                      <span lang="ja" className="order-2 font-jp text-sm text-muted break-words">
                        {e.reading}
                      </span>
                      <span className="order-3 text-xs font-semibold tracking-wide text-muted break-words md:order-4 md:text-sm md:font-normal md:tracking-normal">{e.hanViet}</span>
                      <span className="order-4 mt-0.5 w-full text-sm break-words md:order-3 md:mt-0 md:w-auto">{e.meaning}</span>
                      <span className="order-5 mt-1 flex w-full flex-wrap gap-1.5 text-xs md:mt-0 md:w-auto">
                        <StatusBadge status={status} line={e.line} error={e.error} />
                        {already && <span className="rounded-md bg-sunken px-1.5 py-0.5 text-muted">{t('topicNotebook.daCoTrongSo')}</span>}
                      </span>
                    </div>
                    {e.examples.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-sm text-muted">
                        {e.examples.map((x) => (
                          <li key={x.ja}>
                            <span lang="ja" className="font-jp text-ink">
                              {x.ja}
                            </span>
                            {x.tr && <span> — {x.tr}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {status.kind === 'mine' && checked && (
                      <div className="mt-2">
                        <Segmented
                          size="sm"
                          label={t('vocabImport.cachXuLy', { word: e.word })}
                          value={update.has(e.line) ? 'update' : 'keep'}
                          onChange={(v) => setUpdate((s) => toggle(s, e.line, v === 'update'))}
                          options={[
                            { value: 'keep', label: t('vocabImport.giuNguyen') },
                            { value: 'update', label: t('vocabImport.capNhat') },
                          ]}
                        />
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-6 rounded-2xl border border-line bg-surface p-4 sm:p-5" data-import-target>
            <TargetPicker value={target} onChange={setTarget} defaultName={parsed.title ?? ''} heading={t('vocabImport.luuVao')} />
            <Button onClick={runImport} disabled={!chosen.length} data-import-run className={`${BTN_PRIMARY} mt-4 min-h-12 w-full sm:w-auto`}>
              {t('vocabImport.nhap', { n: chosen.length })}
            </Button>
          </div>
        </section>
      )}
    </div>
  )
}

function StatusBadge({ status, line, error }: { status: Status; line: number; error?: ImportError }) {
  switch (status.kind) {
    case 'error':
      return (
        <span className="rounded-md bg-beni-soft px-1.5 py-0.5 font-medium text-beni" data-badge="error">
          {t('vocabImport.loi', { line, reason: error ? ERROR_TEXT[error]() : '' })}
        </span>
      )
    case 'pending':
      return <span className="rounded-md bg-sunken px-1.5 py-0.5 text-muted">{t('topicNotebook.dangDoiChieu')}</span>
    case 'kotonoha':
      return (
        <span className="rounded-md bg-matsu-soft px-1.5 py-0.5 font-medium text-matsu" data-badge="kotonoha">
          {t('vocabImport.coSan', { label: status.label })}
        </span>
      )
    case 'mine':
      return (
        <span className="rounded-md bg-ai-soft px-1.5 py-0.5 font-medium text-ai" data-badge="mine">
          {t('vocabImport.daCoTuCuaToi')}
        </span>
      )
    default:
      return (
        <span className="rounded-md bg-kihada-soft px-1.5 py-0.5 font-medium" data-badge="new">
          {t('vocabImport.moi')}
        </span>
      )
  }
}
