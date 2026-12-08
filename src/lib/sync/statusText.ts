import { formatDateTime, t } from '../../i18n'
import type { SyncStatus } from './status'

/** Câu trạng thái đồng bộ (Cài đặt, nhãn biểu tượng). */
export function statusText(s: SyncStatus): string {
  switch (s.phase) {
    case 'syncing':
      return t('sync.dangDongBo')
    case 'offline':
      return t('sync.offline')
    case 'error':
      return s.error === 'bad_auth' ? t('sync.loiMaHetHieuLuc') : t('sync.loi')
    default:
      return s.lastSyncAt ? t('sync.trangThaiOk', { time: formatDateTime(s.lastSyncAt, { hour: '2-digit', minute: '2-digit', month: 'numeric', day: 'numeric' }) }) : t('sync.trangThaiChua')
  }
}
