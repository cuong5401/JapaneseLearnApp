import { Link } from 'react-router-dom'
import { AboutSources } from '../components/AboutSources'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { InstallApp } from '../components/InstallApp'
import { ThemeIcon } from '../components/Layout'
import { PageHeader } from '../components/PageHeader'
import { Segmented } from '../components/Segmented'
import { isCurrentId } from '../data'
import { useCards, useDueIds } from '../hooks/useProgress'
import { THEME_LABEL, useTheme, type ThemeChoice } from '../hooks/useTheme'
import { isMastered } from '../lib/srs'
import { t as tr } from '../i18n'
import { SyncIcon } from '../components/sync/SyncIcon'
import { SYNC_CONFIGURED } from '../lib/sync/config'
import { useSyncStatus } from '../lib/sync/status'

const BOX = 'rounded-2xl border border-line bg-surface p-5'
const ROW_LINK = '-mx-2 flex min-h-12 items-center gap-3 rounded-lg px-2 hover:bg-sunken'

function Chevron() {
  return (
    <svg viewBox="0 0 24 24" className="ml-auto size-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

function ProgressSummary() {
  const cards = useCards()
  const due = useDueIds().length
  const all = Object.values(cards).filter((c) => isCurrentId(c.id))
  const totals = [
    { label: tr('common.daHoc'), value: all.length },
    { label: tr('common.daThuoc'), value: all.filter(isMastered).length },
    { label: tr('me.canOnHomNay'), value: due },
  ]
  return (
    <section aria-labelledby="me-progress" className={BOX}>
      <h2 id="me-progress" className="text-lg font-bold">{tr('me.tienDo')}</h2>
      <dl className="mt-3 grid grid-cols-3 divide-x divide-line rounded-xl bg-sunken/60">
        {totals.map((t) => (
          <div key={t.label} className="flex flex-col-reverse px-2 py-3 text-center">
            <dt className="mt-1 text-xs text-muted">{t.label}</dt>
            <dd className="text-2xl font-bold">
              <AnimatedNumber value={t.value} />
            </dd>
          </div>
        ))}
      </dl>
      <Link to="/progress" className={`${ROW_LINK} mt-2 font-medium`}>{tr('me.xemTienDoChi')}<Chevron />
      </Link>
    </section>
  )
}

const THEMES: ThemeChoice[] = ['system', 'light', 'dark']

/** Đồng bộ đang bật: biểu tượng trạng thái nhỏ cạnh dòng Cài đặt. */
function MeSyncIcon() {
  const status = useSyncStatus()
  if (!SYNC_CONFIGURED || status.phase === 'off') return null
  return <SyncIcon status={status} />
}

/** /me: Tiến độ, Cài đặt, Hỏi AI, Giao diện, Cài app, Giới thiệu / nguồn dữ liệu. */
export function Me() {
  const { choice, set } = useTheme()
  return (
    <div className="mx-auto max-w-[880px]">
      <PageHeader title={tr('common.caNhan')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ProgressSummary />

        <section aria-labelledby="me-settings" className={BOX}>
          <h2 id="me-settings" className="text-lg font-bold">{tr('me.caiDat')}</h2>
          <ul className="mt-2">
            <li>
              <Link to="/settings" className={ROW_LINK}>
                <span>
                  <span className="flex items-center gap-2 font-medium">{tr('me.caiDatChung')}<MeSyncIcon /></span>
                  <span className="block text-sm text-muted">{tr('me.aiKeyModelTrinh')}</span>
                </span>
                <Chevron />
              </Link>
            </li>
            <li>
              <Link to="/ai" className={ROW_LINK}>
                <span>
                  <span className="block font-medium">{tr('me.hoiAiTrangDay')}</span>
                  <span className="block text-sm text-muted">{tr('me.lichSuChatTra')}</span>
                </span>
                <Chevron />
              </Link>
            </li>
          </ul>
        </section>

        <section aria-labelledby="me-theme" className={BOX} data-theme-section>
          <h2 id="me-theme" className="text-lg font-bold">{tr('me.giaoDien')}</h2>
          <div className="mt-3 flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-lg bg-sunken text-muted">
              <ThemeIcon choice={choice} />
            </span>
            <Segmented label={tr('me.giaoDien')} value={choice} onChange={set} options={THEMES.map((t) => ({ value: t, label: THEME_LABEL[t] }))} />
          </div>
        </section>

        <section aria-labelledby="me-install" className={BOX}>
          <h2 id="me-install" className="text-lg font-bold">{tr('common.caiApp')}</h2>
          <div className="mt-1">
            <InstallApp />
          </div>
        </section>

        <div className="lg:col-span-2">
          <AboutSources id="me-about" />
        </div>
      </div>
    </div>
  )
}
