import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../components/PageHeader'
import { Button } from '../components/Pressable'
import { Segmented } from '../components/Segmented'
import { SpeakButton } from '../components/SpeakButton'
import { BookColor } from '../components/notebook/BookColor'
import { ColorPicker } from '../components/notebook/SaveSheet'
import { TERM_INFO, VOCAB_DECK_INFO, getTerms } from '../data'
import { useFiles } from '../hooks/useData'
import { useAiSettings } from '../lib/ai/settings'
import { streamTopicWords } from '../lib/ai/topic'
import { AiError, aiErrorText } from '../lib/ai/types'
import { customVocab, customWordId, useCustomWords } from '../lib/customVocab'
import { notebooks, useNotebooks, type NotebookColor } from '../lib/notebooks'
import { showToast } from '../lib/toast'
import {
  TOPIC_COUNTS,
  TOPIC_POS,
  buildVocabIndex,
  isKanaReading,
  matchWord,
  mergeWords,
  wordKey,
  type TopicLevel,
  type TopicOptions,
  type TopicPos,
  type TopicWord,
  type VocabSource,
} from '../lib/topicWords'
import { LEVELS, TERM_CATEGORIES, VOCAB_DECKS, type VocabItem } from '../types'
import { t } from '../i18n'

/** Gợi ý chủ đề mẫu (chạm để điền). */
const SAMPLE_KEYS = ['topicNotebook.mauNhaHang', 'topicNotebook.mauPhongVan', 'topicNotebook.mauLinhKien', 'topicNotebook.mauBenhVien', 'topicNotebook.mauHop', 'topicNotebook.mauThoiTiet'] as const

const POS_LABEL: Record<TopicPos, () => string> = {
  all: () => t('common.tatCa'),
  noun: () => t('topicNotebook.danhTu'),
  verb: () => t('topicNotebook.dongTu'),
  adj: () => t('topicNotebook.tinhTu'),
  phrase: () => t('topicNotebook.cumTu'),
}

const VOCAB_PATHS = VOCAB_DECKS.map((k) => VOCAB_DECK_INFO[k].path)

interface Row extends TopicWord {
  key: string
  checked: boolean
}

type Target = { kind: 'new'; name: string; color: NotebookColor } | { kind: 'book'; id: string }

interface Draft {
  opts: TopicOptions
  rows: Row[]
  target: Target
}

type Filter = 'all' | 'kotonoha' | 'new'

/** Nguồn của một dòng sau khi đối chiếu. */
interface Resolved {
  src: 'kotonoha' | 'mine' | 'new'
  id: string
  /** "N3", "Từ ghép"… (chỉ khi có trong Kotonoha) */
  label?: string
  meaning: string
  hanViet: string
}

const draftKey = (book: string | null) => `jla:ai-topic:${book ?? 'new'}`

function readDraft(book: string | null): Draft | null {
  try {
    const raw = sessionStorage.getItem(draftKey(book))
    return raw ? (JSON.parse(raw) as Draft) : null
  } catch {
    return null
  }
}

function writeDraft(book: string | null, d: Draft | null) {
  try {
    if (d && d.rows.length) sessionStorage.setItem(draftKey(book), JSON.stringify(d))
    else sessionStorage.removeItem(draftKey(book))
  } catch {
    /* chế độ riêng tư: không lưu nháp được */
  }
}

/** Ô chỉnh sửa một từ mới (AI) trước khi lưu: cách đọc, nghĩa, Hán Việt. */
function RowEditor({ row, onSave, onCancel }: { row: Row; onSave: (patch: Partial<Row>) => void; onCancel: () => void }) {
  const [reading, setReading] = useState(row.reading)
  const [meaning, setMeaning] = useState(row.meaning)
  const [hanViet, setHanViet] = useState(row.hanViet)
  const badReading = !isKanaReading(reading.replace(/\s+/g, ''))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (badReading || !meaning.trim()) return
    onSave({ reading: reading.replace(/\s+/g, ''), meaning: meaning.trim(), hanViet: hanViet.trim() })
  }
  const input = 'mt-1 h-11 w-full rounded-lg border-2 border-line bg-paper px-3 outline-none focus:border-ai pointer-coarse:text-base'
  return (
    <form onSubmit={submit} className="mt-2 grid gap-2 rounded-xl bg-sunken p-3 sm:grid-cols-3" data-row-editor>
      <label className="text-sm font-medium">
        {t('topicNotebook.cachDoc')}
        <input lang="ja" value={reading} onChange={(e) => setReading(e.target.value)} className={`${input} font-jp`} aria-invalid={badReading} />
        {badReading && <span className="mt-1 block text-xs text-beni">{t('topicNotebook.cachDocPhaiLaKana')}</span>}
      </label>
      <label className="text-sm font-medium">
        {t('topicNotebook.nghia')}
        <input value={meaning} onChange={(e) => setMeaning(e.target.value)} className={input} />
      </label>
      <label className="text-sm font-medium">
        {t('topicNotebook.hanViet')}
        <input value={hanViet} onChange={(e) => setHanViet(e.target.value)} className={input} />
      </label>
      <div className="flex gap-2 sm:col-span-3">
        <button type="submit" disabled={badReading || !meaning.trim()} className="min-h-11 rounded-lg bg-ai px-4 font-semibold text-on-ai hover:opacity-90 disabled:opacity-40">
          {t('topicNotebook.xong')}
        </button>
        <button type="button" onClick={onCancel} className="min-h-11 rounded-lg border border-line bg-surface px-4 hover:bg-paper">
          {t('common.huy')}
        </button>
      </div>
    </form>
  )
}

/**
 * Tạo sổ tay theo chủ đề bằng AI: nhập chủ đề → AI gợi ý từ (hiện dần) → chọn / bỏ / sửa từng từ → lưu vào sổ.
 * `?so=<id>`: thêm thẳng vào sổ đó ("Thêm từ bằng AI" trong một sổ). Từ có trong Kotonoha lưu id dữ liệu;
 * từ mới vào kho "Từ của tôi" (u-…). Danh sách đang chọn lưu nháp trong sessionStorage.
 */
export function TopicNotebook() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const ai = useAiSettings()
  const nb = useNotebooks()
  const custom = useCustomWords()
  const fixedBook = nb.books.find((b) => b.id === params.get('so')) ?? null
  const bookParam = fixedBook?.id ?? null

  const saved = useMemo(() => readDraft(bookParam), [bookParam])
  const [opts, setOpts] = useState<TopicOptions>(saved?.opts ?? { topic: '', level: ai.level, count: 30, pos: 'all', examples: true })
  const [rows, setRows] = useState<Row[]>(saved?.rows ?? [])
  const [target, setTarget] = useState<Target>(saved?.target ?? (fixedBook ? { kind: 'book', id: fixedBook.id } : { kind: 'new', name: '', color: 'ai' }))
  const [busy, setBusy] = useState<'find' | 'more' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  // Lưu nháp mỗi lần đổi (lỡ rời trang / F5 vẫn còn).
  useEffect(() => writeDraft(bookParam, { opts, rows, target }), [bookParam, opts, rows, target])
  useEffect(() => () => abort.current?.abort(), [])

  // Chỉ mục dữ liệu Kotonoha (từ vựng N5–N1, từ ghép, từ láy, phó từ, thuật ngữ) để đối chiếu.
  const files = useFiles(VOCAB_PATHS)
  const ready = files.status === 'ready'
  const loaded = files.data.filter(Boolean).length
  const index = useMemo(() => {
    if (!ready) return null
    const sources: VocabSource[] = VOCAB_DECKS.map((k, i) => ({ items: (files.data[i] as VocabItem[] | undefined) ?? [], label: VOCAB_DECK_INFO[k].level ?? VOCAB_DECK_INFO[k].name }))
    for (const c of TERM_CATEGORIES) sources.push({ items: getTerms(c), label: TERM_INFO[c].name })
    return buildVocabIndex(sources)
    // files.data là mảng mới mỗi lần render; số file đã tải đủ để biết khi nào dựng lại.
  }, [ready, loaded]) // eslint-disable-line react-hooks/exhaustive-deps

  const targetBookId = target.kind === 'book' ? target.id : null
  const inBook = useMemo(() => new Set((targetBookId ? nb.items[targetBookId] : undefined)?.map((it) => it.ref) ?? []), [nb.items, targetBookId])

  const resolve = (r: Row): Resolved | null => {
    if (!index) return null
    const m = matchWord(index, r)
    if (m) return { src: 'kotonoha', id: m.item.id, label: m.label, meaning: m.item.meaning, hanViet: m.item.hanViet ?? r.hanViet }
    const id = customWordId(r.word, r.reading)
    const mine = custom[id]
    if (mine) return { src: 'mine', id, meaning: mine.meaning, hanViet: mine.hanViet }
    return { src: 'new', id, meaning: r.meaning, hanViet: r.hanViet }
  }
  const resolved = rows.map((r) => ({ row: r, res: resolve(r) }))
  const selectable = (x: (typeof resolved)[number]) => Boolean(x.res) && !inBook.has(x.res!.id)
  const chosen = resolved.filter((x) => x.row.checked && selectable(x))
  const shown = resolved.filter((x) => filter === 'all' || (filter === 'kotonoha' ? x.res?.src === 'kotonoha' : x.res && x.res.src !== 'kotonoha'))

  const run = async (more: boolean) => {
    const topic = opts.topic.trim()
    if (!topic || busy) return
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    setBusy(more ? 'more' : 'find')
    setError(null)
    setNote(null)
    if (!more) {
      setRows([])
      setEditing(null)
      if (target.kind === 'new' && !target.name.trim()) setTarget({ ...target, name: topic })
    }
    const exclude = more ? rows.map((r) => r.word) : []
    try {
      const res = await streamTopicWords({ ...opts, topic }, exclude, (w) => setRows((prev) => mergeWords(prev, [{ ...w, key: wordKey(w), checked: true }])), ctrl.signal)
      if (res.rejected) setNote(t('topicNotebook.daBoMucLoi', { n: res.rejected }))
    } catch (e) {
      // Dừng: giữ phần đã nhận, không báo lỗi.
      if (!(e instanceof AiError && e.kind === 'aborted')) setError(aiErrorText(e))
    } finally {
      if (abort.current === ctrl) {
        abort.current = null
        setBusy(null)
      }
    }
  }

  const stop = () => abort.current?.abort()
  const setChecked = (key: string, checked: boolean) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, checked } : r)))
  const setAll = (checked: boolean) => setRows((prev) => prev.map((r) => ({ ...r, checked })))
  const removeRow = (key: string) => setRows((prev) => prev.filter((r) => r.key !== key))
  const patchRow = (key: string, patch: Partial<Row>) => {
    setRows((prev) => {
      const next = prev.map((r) => (r.key === key ? { ...r, ...patch } : r))
      const edited = next.find((r) => r.key === key)!
      // Sửa cách đọc làm trùng với dòng khác thì bỏ dòng đang sửa.
      const k = wordKey(edited)
      return next.filter((r) => r.key === key || wordKey(r) !== k).map((r) => (r.key === key ? { ...r, key: k } : r))
    })
    setEditing(null)
  }

  const save = () => {
    if (!chosen.length || busy) return
    const fresh = chosen.filter((x) => x.res!.src === 'new').map((x) => x.row)
    if (fresh.length) {
      customVocab.saveMany(
        fresh.map((r) => ({ word: r.word, reading: r.reading, meaning: r.meaning, hanViet: r.hanViet, pos: r.pos, level: r.level, example: r.example, topic: opts.topic.trim() })),
      )
    }
    const bookId = target.kind === 'book' ? target.id : notebooks.create(target.name.trim() || opts.topic.trim(), target.color)
    const name = notebooks.getSnapshot().books.find((b) => b.id === bookId)?.name ?? ''
    const added = notebooks.addMany(
      bookId,
      chosen.map((x) => x.res!.id),
    )
    writeDraft(bookParam, null)
    setRows([])
    navigate(`/notebooks/${bookId}`)
    showToast(t('topicNotebook.daThemVaoSo', { n: added, name }), { label: t('topicNotebook.hocNgay'), to: `/notebooks/${bookId}?bai=1&mode=flashcards` }, 8000)
  }

  const title = fixedBook ? t('topicNotebook.themTuBangAi') : t('topicNotebook.taoTheoChuDe')
  const back = fixedBook ? { to: `/notebooks/${fixedBook.id}`, label: fixedBook.name } : undefined

  if (!ai.hasKey) {
    return (
      <div className="mx-auto max-w-[720px]">
        <PageHeader title={title} back={back} />
        <div data-ai-setup className="rounded-2xl border border-line bg-surface p-6">
          <p className="font-semibold">{t('dockChat.chuaCoApiKey')}</p>
          <p className="mt-1 text-sm text-muted">{t('topicNotebook.canKeyDeGoiY')}</p>
          <p className="mt-1 text-sm text-muted">{t('dockChat.kotonohaGoiThangAi')}</p>
          <Link to="/settings#ai" className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-ai px-5 font-semibold text-on-ai hover:opacity-90">
            {t('dockChat.moCaiDat')}
          </Link>
        </div>
      </div>
    )
  }

  const levelOptions: { value: TopicLevel; label: string }[] = [...LEVELS.map((l) => ({ value: l as TopicLevel, label: l })), { value: 'mixed', label: t('topicNotebook.honHop') }]
  const newCount = resolved.filter((x) => x.res && x.res.src !== 'kotonoha').length

  return (
    <div className="mx-auto max-w-[880px]" data-topic-page>
      <PageHeader title={title} back={back} />

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void run(false)
        }}
        className="rounded-2xl border border-line bg-surface p-4 sm:p-5"
      >
        <label className="block text-sm font-medium" htmlFor="topic-input">
          {t('topicNotebook.chuDe')}
        </label>
        <input
          id="topic-input"
          value={opts.topic}
          onChange={(e) => setOpts({ ...opts, topic: e.target.value })}
          maxLength={80}
          placeholder={t('topicNotebook.viDuChuDe')}
          className="mt-1 h-12 w-full rounded-xl border-2 border-line bg-paper px-4 outline-none focus:border-ai pointer-coarse:text-base"
        />
        <div className="mt-2 flex flex-wrap gap-2" aria-label={t('topicNotebook.goiYChuDe')} role="group">
          {SAMPLE_KEYS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setOpts({ ...opts, topic: t(k) })}
              className="min-h-9 rounded-full border border-line px-3 text-sm text-muted hover:border-ai hover:text-ink pointer-coarse:min-h-11"
            >
              {t(k)}
            </button>
          ))}
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1.5 text-sm font-medium">{t('topicNotebook.trinhDo')}</p>
            <Segmented size="sm" label={t('topicNotebook.trinhDo')} value={opts.level} onChange={(level) => setOpts({ ...opts, level })} options={levelOptions} />
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium">{t('topicNotebook.soTu')}</p>
            <Segmented size="sm" label={t('topicNotebook.soTu')} value={opts.count} onChange={(count) => setOpts({ ...opts, count })} options={TOPIC_COUNTS.map((n) => ({ value: n, label: String(n) }))} />
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium">{t('topicNotebook.loaiTu')}</p>
            <Segmented size="sm" label={t('topicNotebook.loaiTu')} value={opts.pos} onChange={(pos) => setOpts({ ...opts, pos })} options={TOPIC_POS.map((p) => ({ value: p, label: POS_LABEL[p]() }))} />
          </div>
          <label className="flex min-h-11 items-center gap-3 self-end text-sm font-medium">
            <input type="checkbox" checked={opts.examples} onChange={(e) => setOpts({ ...opts, examples: e.target.checked })} className="size-5 accent-[var(--ai)]" />
            {t('topicNotebook.kemCauViDu')}
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {busy === 'find' ? (
            <button type="button" onClick={stop} data-topic-stop className="min-h-11 rounded-lg border-2 border-beni px-5 font-semibold text-beni hover:bg-beni-soft">
              {t('topicNotebook.dung')}
            </button>
          ) : (
            <Button type="submit" disabled={!opts.topic.trim() || busy !== null} className="min-h-11 rounded-lg bg-ai px-5 font-semibold text-on-ai hover:opacity-90 disabled:opacity-40">
              {t('topicNotebook.timTu')}
            </Button>
          )}
          {busy && (
            <span role="status" className="text-sm text-muted">
              {t('topicNotebook.dangTim', { n: rows.length })}
            </span>
          )}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm font-medium text-beni" data-topic-error>
            {error}
            {rows.length > 0 && <span className="font-normal text-muted"> {t('topicNotebook.giuPhanDaNhan', { n: rows.length })}</span>}
          </p>
        )}
        {note && <p className="mt-3 text-sm text-muted">{note}</p>}
      </form>

      {rows.length > 0 && (
        <section className="mt-6" aria-label={t('topicNotebook.danhSachTu')}>
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="font-semibold tabular-nums" data-selected-count>
              {t('topicNotebook.daChon', { n: chosen.length, total: rows.length })}
            </p>
            <button type="button" onClick={() => setAll(true)} className="min-h-11 rounded-lg px-2 text-sm font-medium text-ai hover:bg-ai-soft">
              {t('topicNotebook.chonTatCa')}
            </button>
            <button type="button" onClick={() => setAll(false)} className="min-h-11 rounded-lg px-2 text-sm font-medium text-muted hover:bg-sunken hover:text-ink">
              {t('topicNotebook.boChonTatCa')}
            </button>
            <div className="sm:ml-auto">
              <Segmented
                size="sm"
                label={t('topicNotebook.locTu')}
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all' as Filter, label: t('common.tatCa') },
                  { value: 'kotonoha' as Filter, label: t('topicNotebook.coTrongKotonoha', { n: rows.length - newCount }) },
                  { value: 'new' as Filter, label: t('topicNotebook.tuMoi', { n: newCount }) },
                ]}
              />
            </div>
          </div>

          <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
            {shown.map(({ row, res }) => {
              const already = res ? inBook.has(res.id) : false
              const editable = res?.src === 'new'
              return (
                <li key={row.key} className="px-3 py-2" data-topic-row={row.word} data-src={res?.src} data-checked={row.checked && !already ? 'true' : undefined}>
                  <div className="flex items-start gap-3">
                    <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        checked={row.checked && !already}
                        disabled={already || !res}
                        onChange={(e) => setChecked(row.key, e.target.checked)}
                        aria-label={t('topicNotebook.chonTu', { word: row.word })}
                        className="size-5 accent-[var(--ai)]"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setEditing(editing === row.key ? null : row.key)}
                      disabled={!editable}
                      aria-expanded={editable ? editing === row.key : undefined}
                      aria-label={editable ? t('topicNotebook.suaTu', { word: row.word }) : undefined}
                      className="min-w-0 flex-1 py-1.5 text-left enabled:cursor-pointer"
                    >
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span lang="ja" className="font-jp text-lg font-semibold">
                          {row.word}
                        </span>
                        {row.reading !== row.word && (
                          <span lang="ja" className="font-jp text-sm text-muted">
                            {row.reading}
                          </span>
                        )}
                        {res?.hanViet && <span className="text-xs font-semibold tracking-wide text-muted">{res.hanViet}</span>}
                      </span>
                      <span className="mt-0.5 block text-sm">{res?.meaning ?? row.meaning}</span>
                      <span className="mt-1 flex flex-wrap gap-1.5 text-xs">
                        {!res ? (
                          <span className="rounded-md bg-sunken px-1.5 py-0.5 text-muted">{t('topicNotebook.dangDoiChieu')}</span>
                        ) : res.src === 'kotonoha' ? (
                          <span className="rounded-md bg-matsu-soft px-1.5 py-0.5 font-medium text-matsu" data-badge="kotonoha">
                            {t('topicNotebook.coTrongKotonohaNhan', { label: res.label ?? '' })}
                          </span>
                        ) : res.src === 'mine' ? (
                          <span className="rounded-md bg-ai-soft px-1.5 py-0.5 font-medium text-ai">{t('index.tuCuaToi')}</span>
                        ) : (
                          <span className="rounded-md bg-kihada-soft px-1.5 py-0.5 font-medium" data-badge="new">
                            {t('topicNotebook.tuMoiAi')}
                          </span>
                        )}
                        {already && <span className="rounded-md bg-sunken px-1.5 py-0.5 text-muted">{t('topicNotebook.daCoTrongSo')}</span>}
                      </span>
                    </button>
                    <span className="flex shrink-0 items-center">
                      <SpeakButton text={row.reading || row.word} size="sm" />
                      <button
                        type="button"
                        onClick={() => removeRow(row.key)}
                        aria-label={t('topicNotebook.xoaDong', { word: row.word })}
                        className="grid size-9 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-beni pointer-coarse:size-11"
                      >
                        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                      </button>
                    </span>
                  </div>
                  {editing === row.key && editable && <RowEditor row={row} onSave={(p) => patchRow(row.key, p)} onCancel={() => setEditing(null)} />}
                </li>
              )
            })}
          </ul>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {busy === 'more' ? (
              <button type="button" onClick={stop} className="min-h-11 rounded-lg border-2 border-beni px-4 font-semibold text-beni hover:bg-beni-soft">
                {t('topicNotebook.dung')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void run(true)}
                disabled={busy !== null || !opts.topic.trim()}
                data-topic-more
                className="min-h-11 rounded-lg border-2 border-ai px-4 font-semibold text-ai hover:bg-ai-soft disabled:opacity-40"
              >
                {t('topicNotebook.timThem')}
              </button>
            )}
          </div>

          <div className="mt-6 rounded-2xl border border-line bg-surface p-4 sm:p-5" data-topic-save>
            <h2 className="font-semibold">{t('topicNotebook.luuVao')}</h2>
            {fixedBook ? (
              <p className="mt-2 flex items-center gap-2">
                <BookColor color={fixedBook.color} className="size-5" />
                <span className="font-medium">{fixedBook.name}</span>
              </p>
            ) : (
              <>
                <div className="mt-2">
                  <Segmented
                    size="sm"
                    label={t('topicNotebook.luuVao')}
                    value={target.kind}
                    onChange={(k) => setTarget(k === 'new' ? { kind: 'new', name: opts.topic.trim(), color: 'ai' } : { kind: 'book', id: nb.books[0].id })}
                    options={[
                      { value: 'new', label: t('topicNotebook.soMoi') },
                      { value: 'book', label: t('topicNotebook.soCoSan') },
                    ]}
                  />
                </div>
                {target.kind === 'new' ? (
                  <div className="mt-3">
                    <label className="block text-sm font-medium">
                      {t('notebooks.tenSoTay')}
                      <input
                        value={target.name}
                        onChange={(e) => setTarget({ ...target, name: e.target.value })}
                        maxLength={60}
                        placeholder={opts.topic}
                        className="mt-1 h-11 w-full rounded-lg border-2 border-line bg-paper px-3 outline-none focus:border-ai pointer-coarse:text-base"
                      />
                    </label>
                    <p className="mt-3 mb-1.5 text-sm font-medium">{t('notebooks.mau')}</p>
                    <ColorPicker value={target.color} onChange={(color) => setTarget({ ...target, color })} />
                  </div>
                ) : (
                  <label className="mt-3 block text-sm font-medium">
                    {t('topicNotebook.chonSo')}
                    <select
                      value={target.id}
                      onChange={(e) => setTarget({ kind: 'book', id: e.target.value })}
                      className="mt-1 h-11 w-full rounded-lg border-2 border-line bg-paper px-3 outline-none focus:border-ai pointer-coarse:text-base"
                    >
                      {nb.books.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            <Button
              onClick={save}
              disabled={!chosen.length || busy !== null}
              data-topic-save-button
              className="mt-4 min-h-12 w-full rounded-lg bg-ai px-5 font-semibold text-on-ai hover:opacity-90 disabled:opacity-40 sm:w-auto"
            >
              {t('topicNotebook.luuTu', { n: chosen.length })}
            </Button>
            {newCount > 0 && <p className="mt-2 text-xs text-muted">{t('topicNotebook.tuMoiVaoKho')}</p>}
          </div>
        </section>
      )}
    </div>
  )
}
