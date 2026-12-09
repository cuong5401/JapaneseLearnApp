import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Celebration } from '../components/Celebration'
import { GridCell } from '../components/GridCell'
import { PageHeader } from '../components/PageHeader'
import { Button, ButtonLink } from '../components/Pressable'
import { STUDY_PAGE, SessionPanel, StudyLayout } from '../components/StudyLayout'
import { deckTitle, isCurrentId } from '../data'
import { useEntries, useFiles } from '../hooks/useData'
import { LoadError, PageSkeleton } from '../components/LoadState'
import { isInteractiveTarget } from '../lib/keyboard'
import { progress } from '../lib/progress'
import { LEARN_AHEAD_MS, nextDue } from '../lib/reviewQueue'
import { formatDelay, preview } from '../lib/srs'
import { useSrsSettings } from '../lib/srsSettings'
import { readJSON, writeJSON } from '../lib/storage'
import { useCards, useNow, useReviewQueue } from '../hooks/useProgress'
import { entryFaces, entryLabel as cardLabel, sampleWordIds, type EntryCard } from '../components/study/faces'
import { ReviewCard, type ReviewCardHandle } from '../components/study/ReviewCard'
import type { Grade, KanjiEntry, StudyEntry } from '../types'
import { ResumePrompt } from '../components/study/ResumePrompt'
import { useLeaveGuard, useStudySession } from '../hooks/useStudySession'
import { formatDateTime, t as tr } from '../i18n'
import { tRich } from '../i18n/rich'
import { usePrefetchExamples } from '../hooks/usePrefetchExamples'

/** 4 mức chấm FSRS: Quên (Again) / Khó (Hard) / Nhớ (Good) / Dễ (Easy), phím 1–4. */
const GRADES: { q: Grade; label: string; cls: string }[] = [
  { q: 1, get label() {
    return tr('review.quen')
  }, cls: 'border-beni text-beni hover:bg-beni-soft' },
  { q: 2, get label() {
    return tr('review.kho')
  }, cls: 'border-line hover:bg-sunken' },
  { q: 3, get label() {
    return tr('review.nho')
  }, cls: 'border-line hover:bg-sunken' },
  { q: 4, get label() {
    return tr('review.de')
  }, cls: 'border-matsu text-matsu hover:bg-matsu-soft' },
]

const gradeList = {
  hidden: {},
  show: { transition: { staggerChildren: 0.04 } },
}
const gradeItem = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 500, damping: 32 } },
} as const

const KIND_LABEL = { get word() {
    return tr('common.tuVung')
  }, get kanji() {
    return tr('common.chuHan')
  }, get grammar() {
    return tr('common.nguPhap2')
  }, get radical() {
    return tr('common.boThu')
  }, get counter() {
    return tr('common.cachDem')
  } } as const

function entryLabel(entry: StudyEntry) {
  if (entry.kind === 'word') return tr('review.kindDeck', { kind: KIND_LABEL.word, deck: deckTitle(entry.deck) })
  if (entry.kind === 'counter') return entry.n ? tr('review.so2', { counter: KIND_LABEL.counter, counter2: entry.item.counter }) : `${KIND_LABEL.counter} ${entry.item.level}`
  if (entry.kind === 'grammar') return `${KIND_LABEL.grammar} ${entry.item.level}`
  if (entry.kind === 'radical') return tr('review.so', { radical: KIND_LABEL.radical, no: entry.item.no })
  if (entry.kind === 'char') return KIND_LABEL.kanji
  return entry.item.firstLevel ? tr('review.xuatHienTu', { kanji: KIND_LABEL.kanji, firstLevel: entry.item.firstLevel }) : KIND_LABEL.kanji
}

const SHORTCUTS = [
  { keys: ['Space'], get label() {
    return tr('review.latThe')
  } },
  { keys: ['1'], get label() {
    return tr('review.quen')
  } },
  { keys: ['2'], get label() {
    return tr('review.kho')
  } },
  { keys: ['3'], get label() {
    return tr('review.nho')
  } },
  { keys: ['4'], get label() {
    return tr('review.de')
  } },
]

const NO_IDS: string[] = []

/** Gợi ý vuốt chỉ hiện cho vài thẻ đầu tiên (đếm số lần chấm, lưu trên máy). */
const SWIPE_HINT_KEY = 'review-swipe-hint'
const SWIPE_HINT_TIMES = 5
const NEED_FLIP_MS = 1800
const KANJI_INDEX = ['kanji/kanji.json']
const NO_PATHS: string[] = []

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Hết thẻ đến hạn ngay nhưng còn thẻ đang học sắp đến hạn: đếm ngược, có nút ôn luôn. */
function Countdown({ due, onNow }: { due: number; onNow: () => void }) {
  const now = useNow(1000)
  return (
    <div className="flex flex-col items-center rounded-2xl border border-line bg-surface px-6 py-12 text-center" data-review-countdown>
      <GridCell className="size-24 text-ai">待</GridCell>
      <h2 className="mt-5 text-xl font-semibold">{tRich('review.nextIn', { time: clock(due - now) }, { time: (s) => <span className="tabular-nums">{s}</span> })}
      </h2>
      <p className="mt-2 max-w-sm text-muted">{tr('review.theVuaHocDang')}</p>
      <Button onClick={onNow} className="mt-6 min-h-11 rounded-lg bg-ai px-5 font-semibold text-on-ai hover:opacity-90">{tr('review.onLuonBayGio')}</Button>
    </div>
  )
}

export function Review() {
  const { ids: dueIds, now, newWaiting, reviewWaiting } = useReviewQueue()
  const cards = useCards()
  const settings = useSrsSettings()
  // Thẻ được đưa lên ôn sớm ("Ôn luôn bây giờ")
  const [early, setEarly] = useState<string | null>(null)
  const order = early && !dueIds.includes(early) ? [early, ...dueIds] : dueIds
  // Nạp dữ liệu cho mọi id từng vào hàng đợi trong phiên (thẻ Quên quay lại sau 1 phút không phải tải lại).
  const [known, setKnown] = useState<string[]>(order)
  const missing = order.filter((x) => !known.includes(x))
  if (missing.length) setKnown([...known, ...missing])
  const lookup = useEntries(known)
  // Thẻ có ID không còn tồn tại (bộ mẫu cũ, từ đã xoá) bị bỏ qua.
  const queue = lookup.status === 'ready' ? order.filter((x) => lookup.entries.has(x)) : null
  const [shown, setShown] = useState(false)
  const [done, setDone] = useState(0)
  const [lapses, setLapses] = useState(0)
  // Đếm số lần đã chấm để làm key, thẻ quên quay lại vẫn có hiệu ứng chuyển.
  const [turn, setTurn] = useState(0)
  // Phiên ôn: thẻ nào đến hạn đã nằm trong lịch ôn, chỉ cần nhớ số đã ôn / quên trong phiên.
  const memory = useStudySession<{ done: number; lapses: number }>('review', NO_IDS)
  const { save } = memory
  useEffect(() => {
    if (turn > 0 && queue) save({ done, lapses }, turn, turn + queue.length)
  }, [turn, done, lapses, queue, save])
  const leaveGuard = useLeaveGuard(turn >= 3 && Boolean(queue?.length), { answered: turn, total: turn + (queue?.length ?? 0), unit: 'card' })

  const id = queue?.[0]
  // Câu ví dụ cho thẻ hiện tại + 3 thẻ kế.
  usePrefetchExamples(queue?.slice(0, 4) ?? [])
  const entry = id ? lookup.entries.get(id) : undefined
  const card = id ? cards[id] : undefined

  // Mặt thẻ dùng chung với flashcard (sổ tay): chữ Hán cần vài từ tiêu biểu, bộ thủ cần âm Hán Việt của chữ thuộc bộ.
  const kanjiItems = useMemo(
    () => [...lookup.entries.values()].flatMap((e) => (e.kind === 'kanji' ? [e.item] : [])),
    [lookup.entries],
  )
  const words = useEntries(useMemo(() => sampleWordIds(kanjiItems), [kanjiItems]))
  const hasRadical = useMemo(() => [...lookup.entries.values()].some((e) => e.kind === 'radical'), [lookup.entries])
  const kanjiIndex = useFiles(hasRadical ? KANJI_INDEX : NO_PATHS)
  const kanjiList = kanjiIndex.data[0] as KanjiEntry[] | undefined
  const byChar = useMemo(() => new Map<string, KanjiEntry>((kanjiList ?? []).map((k) => [k.kanji, k])), [kanjiList])
  const faces = useMemo(() => entryFaces(words.entries, byChar), [words.entries, byChar])
  const entryCard: EntryCard | null = id && entry ? { id, entry } : null

  const [swipeHint, setSwipeHint] = useState(() => readJSON<number>(SWIPE_HINT_KEY, 0) < SWIPE_HINT_TIMES)
  // Vuốt khi chưa lật: nhắc "Lật thẻ trước" một lúc.
  const [needFlip, setNeedFlip] = useState(false)
  useEffect(() => {
    if (!needFlip) return
    const timer = setTimeout(() => setNeedFlip(false), NEED_FLIP_MS)
    return () => clearTimeout(timer)
  }, [needFlip])
  const cardRef = useRef<ReviewCardHandle>(null)

  // Nhãn thời gian tới lần ôn tiếp theo trên 4 nút (xem trước bằng scheduler.repeat)
  const previews = useMemo(() => {
    if (!card) return []
    const p = preview(card, now, settings)
    return GRADES.map((g) => formatDelay(p[g.q].due - now))
  }, [card, now, settings])

  const upcoming = useMemo(() => nextDue(cards, now, isCurrentId), [cards, now])

  const grade = (q: Grade) => {
    if (!id) return
    progress.grade(id, q)
    setShown(false)
    setNeedFlip(false)
    if (swipeHint) {
      const n = readJSON<number>(SWIPE_HINT_KEY, 0) + 1
      writeJSON(SWIPE_HINT_KEY, n)
      if (n >= SWIPE_HINT_TIMES) setSwipeHint(false)
    }
    setTurn((t) => t + 1)
    if (id === early) setEarly(null)
    if (q === 1) setLapses((l) => l + 1)
    else setDone((d) => d + 1)
  }

  // Phím 1–4 gọi đúng hàm chấm của lần render mới nhất
  const gradeRef = useRef(grade)
  useEffect(() => {
    gradeRef.current = grade
  })
  useEffect(() => {
    if (!id || memory.offer) return
    const onKey = (e: KeyboardEvent) => {
      // Focus ở thẻ: Space / Enter để nút lật tự bấm.
      const onCard = e.target instanceof Element && e.target.closest('[data-flip-card]') !== null
      if (onCard && (e.key === ' ' || e.key === 'Enter')) return
      if (e.ctrlKey || e.metaKey || e.altKey || (isInteractiveTarget(e) && !onCard)) return
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        setShown((v) => !v)
      } else if (shown && ['1', '2', '3', '4'].includes(e.key)) gradeRef.current(GRADES[Number(e.key) - 1].q)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [id, shown, memory.offer])

  if (lookup.status === 'error') return <LoadError error={lookup.error} onRetry={lookup.retry} />
  if (queue === null) return <PageSkeleton header rows={4} />

  if (memory.offer && queue.length > 0) {
    const saved = memory.offer
    return (
      <div className={STUDY_PAGE}>
        <PageHeader title={tr('common.onTap')} />
        <ResumePrompt
          answered={saved.answered}
          total={saved.answered + queue.length}
          unit="card"
          onResume={() => {
            setDone(saved.state.done ?? 0)
            setLapses(saved.state.lapses ?? 0)
            setTurn(saved.answered)
            memory.dismiss()
          }}
          onRestart={memory.restart}
        />
      </div>
    )
  }

  if (!entry || !card) {
    const soon = upcoming && upcoming.due - now <= LEARN_AHEAD_MS ? upcoming : null
    const waiting = newWaiting + reviewWaiting
    return (
      <div className="mx-auto max-w-[560px]">
        {done > 0 && !soon && <Celebration />}
        <PageHeader title={tr('common.onTap')} />
        {soon ? (
          <Countdown due={soon.due} onNow={() => setEarly(soon.id)} />
        ) : (
          <div className="flex flex-col items-center rounded-2xl border border-line bg-surface px-6 py-12 text-center" data-review-done>
            <GridCell className="size-24 text-matsu">済</GridCell>
            <h2 className="mt-5 text-xl font-semibold">
              {done > 0 ? tr('review.xongTheHetThe', { done }) : tr('review.chuaCoTheNao')}
            </h2>
            <p className="mt-2 max-w-sm text-muted">
              {upcoming
                ? tr('review.theTiepTheoDen', { time: formatDateTime(upcoming.due, { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) })
                : tr('review.hocTuMoiBang')}
              {waiting > 0 && tr('review.conTheChoNgay', { waiting })}
            </p>
            <ButtonLink to="/" className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-ai px-5 font-semibold text-on-ai">{tr('review.chonBaiHoc')}</ButtonLink>
          </div>
        )}
      </div>
    )
  }

  const aside = (
    <SessionPanel
      title={tr('review.phienOnTap')}
      stats={[
        { label: tr('review.conLai'), value: queue.length },
        { label: tr('review.daXong'), value: done, tone: 'good' },
        { label: tr('review.quenTrongPhien'), value: lapses, tone: 'bad' },
      ]}
      shortcuts={SHORTCUTS}
    />
  )

  return (
    <div className={STUDY_PAGE}>
      <PageHeader title={tr('common.onTap')}>
        <span className="text-sm tabular-nums text-muted lg:hidden">{tr('review.conThe', { length: queue.length })}</span>
      </PageHeader>

      <StudyLayout aside={aside}>
        {leaveGuard}
        <p className="mb-2 h-5 truncate text-center text-xs text-muted">{entryLabel(entry)}</p>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={turn}
            initial={{ opacity: 0, x: 32 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
            {entryCard && (
              <ReviewCard
                ref={cardRef}
                card={entryCard}
                faces={faces}
                label={cardLabel(entry)}
                flipped={shown}
                onFlip={() => {
                  setNeedFlip(false)
                  setShown((v) => !v)
                }}
                onGrade={grade}
                onNeedFlip={() => {
                  setNeedFlip(true)
                  cardRef.current?.nudge()
                }}
                gradeLabels={GRADES.map((g) => g.label)}
                delays={previews}
              />
            )}
          </motion.div>
        </AnimatePresence>

        <div className="mt-4 min-h-14">
          {shown ? (
            <motion.div key={`grades-${turn}`} className="grid grid-cols-4 gap-2" variants={gradeList} initial="hidden" animate="show">
              {GRADES.map((g, i) => (
                <motion.button
                  key={g.q}
                  type="button"
                  variants={gradeItem}
                  whileTap={{ scale: 0.97 }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => grade(g.q)}
                  data-grade={g.q}
                  className={`flex min-h-14 flex-col items-center justify-center rounded-lg border-2 bg-surface font-semibold ${g.cls}`}
                >
                  {g.label}
                  <span className="text-[11px] font-normal text-muted" data-grade-delay>
                    {previews[i]}
                  </span>
                </motion.button>
              ))}
            </motion.div>
          ) : (
            <p className={`flex min-h-14 items-center justify-center text-center text-sm ${needFlip ? 'font-medium text-beni' : 'text-muted'}`} data-review-hint aria-live="polite">
              {needFlip ? tr('review.latTheTruoc') : tr('review.chamDeLat')}
            </p>
          )}
        </div>
        <p className="mt-2 min-h-8 text-center text-xs text-muted" data-swipe-hint>
          {swipeHint && tr('review.swipeHint')}
        </p>
      </StudyLayout>
    </div>
  )
}
