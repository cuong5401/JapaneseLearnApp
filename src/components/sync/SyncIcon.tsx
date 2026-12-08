import { t } from '../../i18n'
import { statusText } from '../../lib/sync/statusText'
import type { SyncStatus } from '../../lib/sync/status'

/** Biểu tượng mây nhỏ cho trạng thái đồng bộ (Cài đặt, trang Cá nhân). */
export function SyncIcon({ status }: { status: SyncStatus }) {
  const tone = status.phase === 'error' ? 'text-beni' : status.phase === 'offline' ? 'text-muted' : 'text-matsu'
  const label = t('sync.trangThaiIcon', { status: statusText(status) })
  return (
    <span role="img" aria-label={label} title={label} className={`inline-flex shrink-0 ${tone}`} data-sync-icon={status.phase}>
      <svg viewBox="0 0 24 24" className={`size-5 ${status.phase === 'syncing' ? 'animate-pulse' : ''}`} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M7 18h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.4 9.1 4.5 4.5 0 0 0 7 18Z" />
        {status.phase === 'error' ? (
          <path d="M12 10.5v3M12 15.8v.1" />
        ) : status.phase === 'offline' ? (
          <path d="M9.5 12.5l5 3M14.5 12.5l-5 3" />
        ) : (
          <path d="M9.5 13.5l1.8 1.8 3.4-3.6" />
        )}
      </svg>
    </span>
  )
}
