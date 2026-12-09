import { aiComplete } from '../ai/complete'
import { aiSettings } from '../ai/settings'
import { dayKey } from '../day'

/**
 * Dịch câu ví dụ sang tiếng Việt (chỉ gửi câu ví dụ, không gửi gì khác):
 *  - Gemini (khi nhà cung cấp AI là Gemini và có key): gom tối đa BATCH câu một lần gọi;
 *  - MyMemory (miễn phí, không key): mỗi câu một request, giới hạn ~5.000 ký tự / ngày đếm trên máy.
 */
export const BATCH = 20
export const MYMEMORY_API = 'https://api.mymemory.translated.net/get'
export const MYMEMORY_DAILY_CHARS = 5000
export const MYMEMORY_TIMEOUT_MS = 8000

export interface ToTranslate {
  ja: string
  /** Bản tiếng Anh tham khảo (nếu có) */
  en?: string
}

/** Có dịch bằng Gemini được không (bản dev: cả provider mock cho test). */
export function geminiAvailable(): boolean {
  const s = aiSettings.getSnapshot()
  return s.hasKey && (s.provider === 'gemini' || (import.meta.env.DEV && s.provider === 'mock'))
}

export const TRANSLATE_BATCH_TAG = 'kotonoha-translate-batch'

/** Đọc mảng chuỗi JSON trong câu trả lời (có thể bọc ```json). Sai số phần tử / định dạng → ném lỗi. */
export function parseBatch(text: string, n: number): string[] {
  const m = text.match(/\[[\s\S]*\]/)
  if (!m) throw new Error('no array') // i18n-ignore
  const raw = JSON.parse(m[0]) as unknown
  if (!Array.isArray(raw) || raw.length !== n) throw new Error('bad length') // i18n-ignore
  return raw.map((x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : ''))
}

/* i18n-ignore-start: prompt dịch luôn ra tiếng Việt (dữ liệu học), không phải chữ giao diện */
export async function translateBatchAi(list: readonly ToTranslate[], signal?: AbortSignal): Promise<string[]> {
  const lines = list.map((x, i) => `${i + 1}. ${x.ja}${x.en ? `\n   (EN tham khảo: ${x.en})` : ''}`).join('\n')
  const text = await aiComplete(
    'Bạn là người dịch Nhật–Việt. Dịch từng câu tiếng Nhật sang tiếng Việt tự nhiên, sát nghĩa (bản tiếng Anh chỉ để tham khảo). Chỉ trả về một mảng JSON các chuỗi, đúng thứ tự và đúng số câu, không giải thích.',
    `[${TRANSLATE_BATCH_TAG}]\nDịch ${list.length} câu:\n${lines}`,
    signal,
  )
  return parseBatch(text, list.length)
}
/* i18n-ignore-end */

/* ───────────── MyMemory ───────────── */

export interface QuotaStore {
  get(): { day: string; chars: number; stopped?: boolean } | null
  set(v: { day: string; chars: number; stopped?: boolean }): void
}

const QUOTA_KEY = 'jla:mymemory-quota'
export const localQuota: QuotaStore = {
  get() {
    try {
      return JSON.parse(localStorage.getItem(QUOTA_KEY) ?? 'null')
    } catch {
      return null
    }
  },
  set(v) {
    try {
      localStorage.setItem(QUOTA_KEY, JSON.stringify(v))
    } catch {
      /* bỏ qua */
    }
  },
}

/** Còn được dịch câu dài `len` ký tự hôm nay không. */
export function quotaAllows(q: QuotaStore, len: number, now: number): boolean {
  const cur = q.get()
  const day = dayKey(now)
  if (!cur || cur.day !== day) return len <= MYMEMORY_DAILY_CHARS
  return !cur.stopped && cur.chars + len <= MYMEMORY_DAILY_CHARS
}

function quotaAdd(q: QuotaStore, len: number, now: number, stop = false) {
  const cur = q.get()
  const day = dayKey(now)
  const base = cur && cur.day === day ? cur : { day, chars: 0 }
  q.set({ day, chars: base.chars + len, ...(stop || base.stopped ? { stopped: true } : {}) })
}

export class QuotaError extends Error {}

/**
 * Dịch một câu bằng MyMemory (ja → vi). Hết quota trong ngày → QuotaError (không gửi request).
 * Bị giới hạn (429 / responseStatus khác 200) → đánh dấu dừng tới hôm sau, ném QuotaError.
 */
export async function translateMyMemory(
  ja: string,
  opts: { fetch?: typeof fetch; quota?: QuotaStore; now?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const f = opts.fetch ?? fetch
  const q = opts.quota ?? localQuota
  const now = opts.now ?? Date.now()
  if (!quotaAllows(q, ja.length, now)) throw new QuotaError('quota') // i18n-ignore
  quotaAdd(q, ja.length, now)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), MYMEMORY_TIMEOUT_MS)
  const onAbort = () => ctrl.abort()
  opts.signal?.addEventListener('abort', onAbort)
  try {
    const res = await f(`${MYMEMORY_API}?q=${encodeURIComponent(ja)}&langpair=ja|vi`, { signal: ctrl.signal })
    if (res.status === 429) {
      quotaAdd(q, 0, now, true)
      throw new QuotaError('429') // i18n-ignore
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`) // i18n-ignore
    const json = (await res.json()) as { responseStatus?: number | string; responseData?: { translatedText?: string } }
    const status = Number(json.responseStatus)
    if (status === 429 || status === 403) {
      quotaAdd(q, 0, now, true)
      throw new QuotaError(String(status))
    }
    const text = json.responseData?.translatedText?.trim() ?? ''
    // MyMemory trả câu báo lỗi viết hoa ("MYMEMORY WARNING…", "QUERY LENGTH LIMIT…") với status 200.
    if (status !== 200 || !text || /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE PAIR|PLEASE SELECT/i.test(text)) throw new Error('bad response') // i18n-ignore
    return text
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onAbort)
  }
}
