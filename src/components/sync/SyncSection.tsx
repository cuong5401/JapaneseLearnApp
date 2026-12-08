import { useState, type FormEvent } from 'react'
import { ConfirmDialog } from '../ConfirmDialog'
import { t } from '../../i18n'
import { downloadProgressFile } from '../../lib/exportProgress'
import { showToast } from '../../lib/toast'
import { formatCode, maskCode, normalizeCode } from '../../lib/sync/code'
import { codeVersionOf, SYNC_CODE_LENGTH } from '../../lib/sync/config'
import type { StoredKeys } from '../../lib/sync/crypto'
import type { JoinError } from '../../lib/sync/engine'
import { syncStorage } from '../../lib/sync/state'
import { useSyncStatus, type SyncStatus } from '../../lib/sync/status'
import { statusText } from '../../lib/sync/statusText'
import { SyncIcon } from './SyncIcon'

/** Engine đồng bộ chỉ nạp khi người dùng thao tác (không nạp khi chỉ mở Cài đặt). */
const loadEngine = () => import('../../lib/sync/engine').then((m) => m.syncEngine())

const BTN_PRIMARY = 'min-h-11 rounded-lg bg-ai px-4 font-semibold text-on-ai hover:opacity-90 disabled:opacity-40'
const BTN_OUTLINE = 'min-h-11 rounded-lg border-2 border-ai px-4 font-semibold text-ai hover:bg-ai-soft disabled:opacity-40'
const BTN_PLAIN = 'min-h-11 rounded-lg border border-line bg-surface px-4 font-medium hover:bg-sunken disabled:opacity-40'
const BTN_DANGER = 'min-h-11 rounded-lg border border-beni px-4 font-medium text-beni hover:bg-beni-soft disabled:opacity-40'

type View =
  | { kind: 'idle' }
  | { kind: 'busy'; text: string; progress?: number }
  | { kind: 'enter' }
  | { kind: 'confirm'; code: string; stored: StoredKeys }
  | { kind: 'created'; code: string }

const joinErrorText = (e: JoinError | string) =>
  e === 'bad_code'
    ? t('sync.loiMaKhongHopLe', { n: SYNC_CODE_LENGTH })
    : e === 'wrong_code' || e === 'bad_auth'
      ? t('sync.loiMaSai')
      : e === 'rate_limited'
        ? t('sync.loiThuQuaNhieu')
        : e === 'network'
          ? t('sync.loiMang')
          : t('sync.loiServer')

const errorOf = (e: unknown) => joinErrorText((e as { code?: string })?.code ?? 'network')

/** Cài đặt → Đồng bộ (chỉ hiện khi bản build có cấu hình Supabase). */
export function SyncSection() {
  const status = useSyncStatus()
  const enabled = status.phase !== 'off'
  const [view, setView] = useState<View>({ kind: 'idle' })
  const [input, setInput] = useState('')
  const [error, setError] = useState('')

  const enable = async () => {
    setError('')
    setView({ kind: 'busy', text: t('sync.dangTaoMa') })
    try {
      const engine = await loadEngine()
      const code = await engine.enable((done, total) => setView({ kind: 'busy', text: t('sync.dangDayLen', { done, total }), progress: total ? done / total : 0 }))
      setView({ kind: 'created', code })
    } catch (e) {
      setView({ kind: 'idle' })
      setError(errorOf(e))
    }
  }

  const join = async (code: string, stored: StoredKeys) => {
    setView({ kind: 'busy', text: t('sync.dangTaiVe', { n: 0 }) })
    try {
      const engine = await loadEngine()
      const n = await engine.join(code, stored, (k) => setView({ kind: 'busy', text: t('sync.dangTaiVe', { n: k }) }))
      setView({ kind: 'idle' })
      setInput('')
      showToast(t('sync.daNhapMa', { n }))
    } catch (e) {
      setView({ kind: 'enter' })
      setError(errorOf(e))
    }
  }

  const submitCode = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    const code = normalizeCode(input)
    if (!codeVersionOf(code)) {
      setError(joinErrorText('bad_code'))
      return
    }
    setView({ kind: 'busy', text: t('sync.dangKiemTra') })
    const engine = await loadEngine()
    const r = await engine.check(code)
    if (!r.ok) {
      setView({ kind: 'enter' })
      setError(joinErrorText(r.error))
      return
    }
    const { hasLearningData } = await import('../../lib/sync/stores')
    if (hasLearningData()) setView({ kind: 'confirm', code, stored: r.stored })
    else await join(code, r.stored)
  }

  return (
    <section aria-labelledby="sync-title" data-sync-section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <h2 id="sync-title" className="flex items-center gap-2 text-lg font-bold">
        {t('sync.tieuDe')}
        {enabled && <SyncIcon status={status} />}
      </h2>
      <p className="mt-1 text-sm text-muted">{t('sync.moTa')}</p>

      {view.kind === 'created' ? (
        <CreatedCode code={view.code} onDone={() => setView({ kind: 'idle' })} />
      ) : view.kind === 'busy' ? (
        <div role="status" className="mt-4">
          <p className="text-sm font-medium">{view.text}</p>
          {view.progress !== undefined && (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken" aria-hidden>
              <div className="h-full rounded-full bg-ai transition-[width]" style={{ width: `${Math.round(view.progress * 100)}%` }} />
            </div>
          )}
        </div>
      ) : enabled ? (
        <EnabledPanel status={status} />
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-line p-4">
            <p className="text-sm text-muted">{t('sync.batDongBoMoTa')}</p>
            <button type="button" onClick={() => void enable()} className={`${BTN_PRIMARY} mt-3`}>{t('sync.batDongBo')}</button>
          </div>
          <form onSubmit={(e) => void submitCode(e)} className="rounded-xl border border-line p-4">
            <p className="text-sm text-muted">{t('sync.nhapMaMoTa')}</p>
            {view.kind === 'enter' ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <input
                  autoFocus
                  value={input}
                  onChange={(e) => setInput(formatCode(normalizeCode(e.target.value)))}
                  aria-label={t('sync.oNhapMa')}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  inputMode="text"
                  className="h-11 w-40 rounded-lg border-2 border-line bg-paper px-3 font-mono text-lg tracking-widest uppercase focus:border-ai focus:outline-none pointer-coarse:text-base"
                />
                <button type="submit" disabled={!input} className={BTN_PRIMARY}>{t('sync.ketNoi')}</button>
              </div>
            ) : (
              <button type="button" onClick={() => setView({ kind: 'enter' })} className={`${BTN_OUTLINE} mt-3`}>{t('sync.nhapMa')}</button>
            )}
          </form>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-sm font-medium text-beni">{error}</p>}

      {view.kind === 'confirm' && (
        <ConfirmDialog
          title={t('sync.ghiDeTieuDe')}
          confirmLabel={t('sync.tiepTuc')}
          cancelLabel={t('common.huy')}
          danger
          onConfirm={() => void join(view.code, view.stored)}
          onCancel={() => setView({ kind: 'enter' })}
        >
          <p>{t('sync.ghiDeNoiDung')}</p>
          <button
            type="button"
            onClick={() => {
              downloadProgressFile()
              showToast(t('sync.daXuat'))
            }}
            className={`${BTN_OUTLINE} mt-3`}
          >{t('sync.xuatTruoc')}</button>
        </ConfirmDialog>
      )}
    </section>
  )
}

function CreatedCode({ code, onDone }: { code: string; onDone: () => void }) {
  const copy = () => {
    void navigator.clipboard?.writeText(formatCode(code)).then(() => showToast(t('sync.daSaoChep')), () => {})
  }
  return (
    <div className="mt-4 rounded-xl border-2 border-ai bg-ai-soft/40 p-4" data-sync-created>
      <p className="text-sm font-semibold">{t('sync.maCuaBan')}</p>
      <p className="mt-2 font-mono text-4xl font-bold tracking-[0.2em] select-all" data-sync-code>{formatCode(code)}</p>
      <p className="mt-3 text-sm">{t('sync.nhacMa')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={copy} className={BTN_OUTLINE}>{t('sync.saoChep')}</button>
        <button type="button" onClick={onDone} className={BTN_PRIMARY}>{t('sync.xong')}</button>
      </div>
    </div>
  )
}

function EnabledPanel({ status }: { status: SyncStatus }) {
  const [reveal, setReveal] = useState(false)
  const [dialog, setDialog] = useState<'off' | 'del1' | 'del2' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const code = syncStorage(localStorage).code() ?? ''

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4">
      <p role="status" className={`text-sm font-medium ${status.phase === 'error' ? 'text-beni' : status.phase === 'idle' ? 'text-matsu' : 'text-muted'}`} data-sync-status={status.phase}>
        {statusText(status)}
      </p>
      {status.skipped > 0 && <p className="mt-1 text-xs text-muted">{t('sync.boQuaMuc', { n: status.skipped })}</p>}
      <div className="mt-3 flex items-center gap-3">
        <span className="text-sm text-muted">{t('sync.oNhapMa')}</span>
        <button
          type="button"
          onClick={() => setReveal((r) => !r)}
          aria-label={reveal ? t('sync.anMa') : t('sync.hienMa')}
          aria-pressed={reveal}
          className="min-h-11 rounded-lg border border-line bg-paper px-3 font-mono text-lg tracking-widest hover:bg-sunken"
          data-sync-code
        >
          {reveal ? formatCode(code) : maskCode(code)}
        </button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={busy || status.phase === 'syncing'} onClick={() => void run(async () => (await loadEngine()).sync())} className={BTN_PRIMARY}>
          {status.phase === 'error' ? t('sync.thuLai') : t('sync.dongBoNgay')}
        </button>
        <button type="button" disabled={busy} onClick={() => setDialog('off')} className={BTN_PLAIN}>{t('sync.tat')}</button>
        <button type="button" disabled={busy} onClick={() => setDialog('del1')} className={BTN_DANGER}>{t('sync.xoaServer')}</button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-medium text-beni">{error}</p>}

      {dialog === 'off' && (
        <ConfirmDialog
          title={t('sync.tatTieuDe')}
          confirmLabel={t('sync.tatNut')}
          cancelLabel={t('common.huy')}
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null)
            void run(async () => {
              ;(await loadEngine()).disable()
              showToast(t('sync.daTat'))
            })
          }}
        >
          <p>{t('sync.tatNoiDung')}</p>
        </ConfirmDialog>
      )}
      {dialog === 'del1' && (
        <ConfirmDialog title={t('sync.xoaTieuDe')} confirmLabel={t('sync.tiepTuc')} cancelLabel={t('common.huy')} danger onCancel={() => setDialog(null)} onConfirm={() => setDialog('del2')}>
          <p>{t('sync.xoaNoiDung')}</p>
        </ConfirmDialog>
      )}
      {dialog === 'del2' && (
        <ConfirmDialog
          title={t('sync.xoaBuoc2TieuDe')}
          confirmLabel={t('sync.xoaVinhVien')}
          cancelLabel={t('common.huy')}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null)
            void run(async () => {
              await (await loadEngine()).deleteServer()
              showToast(t('sync.daXoa'))
            })
          }}
        >
          <p>{t('sync.xoaBuoc2NoiDung')}</p>
        </ConfirmDialog>
      )}
    </div>
  )
}
