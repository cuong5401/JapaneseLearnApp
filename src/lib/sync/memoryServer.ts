import { sha256Hex } from './crypto'

/**
 * Bản mô phỏng trong bộ nhớ của các hàm SQL (supabase/migrations/001_sync.sql), cùng ngữ nghĩa và cùng mã lỗi:
 * dùng cho Vitest và cho Playwright (route mock Supabase). Không nằm trong bundle app.
 */
interface Group {
  authHash: string
  rev: number
  codeVersion: number
  items: Map<string, { data: string | null; iv: string | null; deleted: boolean; rev: number }>
}

export const LIMITS = { maxItems: 500, maxItemBytes: 65536, maxGroupBytes: 10 * 1024 * 1024, failures: 20, windowMs: 10 * 60_000 }

export function createMemoryServer(now: () => number = Date.now) {
  const groups = new Map<string, Group>()
  const failures: { ip: string; at: number }[] = []
  /** Mọi lời gọi (tên hàm + số mục trả về / gửi lên) để test đếm. */
  const calls: { fn: string; items: number }[] = []

  async function auth(id: string, token: string, ip: string): Promise<Group | { error: string }> {
    const t = now()
    if (failures.filter((f) => f.ip === ip && f.at > t - LIMITS.windowMs).length >= LIMITS.failures) return { error: 'rate_limited' }
    const g = groups.get(id)
    if (!g || g.authHash !== (await sha256Hex(token))) {
      failures.push({ ip, at: t })
      return { error: 'bad_auth' }
    }
    return g
  }

  const size = (g: Group) => [...g.items.values()].reduce((n, x) => n + (x.data?.length ?? 0), 0)

  async function rpc(fn: string, a: Record<string, unknown>, ip = 'test'): Promise<Record<string, unknown>> {
    const id = String(a.p_id)
    if (fn === 'sync_create') {
      calls.push({ fn, items: 0 })
      if (groups.has(id)) return { error: 'exists' }
      groups.set(id, { authHash: await sha256Hex(String(a.p_auth)), rev: 0, codeVersion: Number(a.p_code_version), items: new Map() })
      return { ok: true, rev: 0 }
    }
    const g = await auth(id, String(a.p_auth), ip)
    if ('error' in g) {
      calls.push({ fn, items: 0 })
      return g
    }
    switch (fn) {
      case 'sync_head':
        calls.push({ fn, items: 0 })
        return { rev: g.rev, code_version: g.codeVersion }
      case 'sync_pull': {
        const since = Number(a.p_since_rev) || 0
        const limit = Math.min(1000, Math.max(1, Number(a.p_limit) || 500))
        const all = [...g.items.entries()].filter(([, x]) => x.rev > since).sort((x, y) => x[1].rev - y[1].rev)
        const items = all.slice(0, limit).map(([key, x]) => ({ key, data: x.data, iv: x.iv, deleted: x.deleted, rev: x.rev }))
        calls.push({ fn, items: items.length })
        return { rev: g.rev, items, more: all.length > limit }
      }
      case 'sync_push': {
        const list = (a.p_items as { key: string; data: string | null; iv: string | null; deleted?: boolean }[]) ?? []
        calls.push({ fn, items: list.length })
        if (list.length > LIMITS.maxItems) return { error: 'too_many' }
        if (list.some((x) => !x.key || x.key.length > 64 || (x.data?.length ?? 0) > LIMITS.maxItemBytes)) return { error: 'too_large' }
        const keys = new Set(list.map((x) => x.key))
        const rest = [...g.items.entries()].filter(([k]) => !keys.has(k)).reduce((n, [, x]) => n + (x.data?.length ?? 0), 0)
        if (rest + list.reduce((n, x) => n + (x.data?.length ?? 0), 0) > LIMITS.maxGroupBytes) return { error: 'quota' }
        const prev = g.rev
        for (const x of list) g.items.set(x.key, { data: x.data ?? null, iv: x.iv ?? null, deleted: Boolean(x.deleted), rev: ++g.rev })
        return { rev: g.rev, prev }
      }
      case 'sync_delete_group':
        calls.push({ fn, items: 0 })
        groups.delete(id)
        return { ok: true }
    }
    return { error: 'server' }
  }

  return { rpc, groups, calls, failures, size: (id: string) => (groups.has(id) ? size(groups.get(id)!) : 0) }
}
export type MemoryServer = ReturnType<typeof createMemoryServer>
