import { useSyncExternalStore } from 'react'
import { SYNC_CONFIGURED } from './config'
import { syncEnabledHere, syncStorage } from './state'

/** Trạng thái đồng bộ để hiển thị (Cài đặt, Cá nhân). Module nhỏ, không nạp engine / Supabase. */
export type SyncPhase = 'off' | 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncStatus {
  phase: SyncPhase
  lastSyncAt: number
  /** Mã lỗi (SyncErrorCode) khi phase = 'error' */
  error?: string
  /** Tiến độ khi đẩy / tải toàn bộ */
  progress?: { done: number; total: number }
  /** Số mục tải về bị hỏng (giải mã / kiểm tra lỗi) đã bỏ qua */
  skipped: number
}

const initial = (): SyncStatus => {
  if (!SYNC_CONFIGURED || !syncEnabledHere()) return { phase: 'off', lastSyncAt: 0, skipped: 0 }
  let lastSyncAt = 0
  try {
    lastSyncAt = syncStorage(localStorage).state().lastSyncAt
  } catch {
    // không có localStorage
  }
  return { phase: 'idle', lastSyncAt, skipped: 0 }
}

let status: SyncStatus | null = null
const listeners = new Set<() => void>()

export const syncStatus = {
  get: (): SyncStatus => (status ??= initial()),
  set(patch: Partial<SyncStatus>) {
    status = { ...syncStatus.get(), ...patch }
    listeners.forEach((l) => l())
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
}

export const useSyncStatus = () => useSyncExternalStore(syncStatus.subscribe, syncStatus.get)
