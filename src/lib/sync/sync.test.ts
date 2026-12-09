import { describe, expect, it, vi } from 'vitest'
import type { SrsCard } from '../../types'
import { initialState } from '../notebooks'
import { SRS_DEFAULTS } from '../srsSettings'
import { fsrsCard } from '../testCards'
import { apiFromRpc, type SyncApi } from './api'
import { CODE_ALPHABET, formatCode, generateCode, maskCode, normalizeCode } from './code'
import { codeVersionOf, CODE_VERSIONS, currentCodeVersion, SYNC_CODE_LENGTH } from './config'
import { decryptItem, deriveStoredKeys, encryptItem, importKeys, serverKey } from './crypto'
import { createSyncEngine } from './engine'
import { applyChanges, collectAll, decide, sanitizeValue, type LearningSnapshot } from './items'
import { createMemoryServer, LIMITS } from './memoryServer'
import { syncStorage, type KV } from './state'
import type { StoreBridge } from './stores'

const ITER = 1000

function memKV(): KV & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) }
}

const empty = (): LearningSnapshot => ({
  cards: {},
  log: [],
  notebooks: initialState(0),
  custom: {},
  ai: {},
  checked: {},
  kana: {},
  examples: {},
  srsSettings: SRS_DEFAULTS,
  lessonSize: 20,
})

/** Store giả trong bộ nhớ, cùng hành vi với liveStores (notebooks rỗng → sổ mặc định). */
function fakeStores(init: Partial<LearningSnapshot> = {}): StoreBridge & { snap: LearningSnapshot; set(p: Partial<LearningSnapshot>): void } {
  const subs = new Set<(d: never) => void>()
  const s = {
    snap: { ...empty(), ...init },
    read: () => s.snap,
    write(p: Partial<LearningSnapshot>) {
      s.snap = { ...s.snap, ...p }
      if (p.notebooks && !p.notebooks.books.length) s.snap.notebooks = initialState(0)
    },
    set(p: Partial<LearningSnapshot>) {
      s.write(p)
    },
    subscribe(cb: (d: never) => void) {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    clear() {
      s.snap = empty()
    },
  }
  return s as never
}

function device(server: ReturnType<typeof createMemoryServer>, init: Partial<LearningSnapshot> = {}, clock = { t: 1_000_000 }) {
  const kv = memKV()
  const stores = fakeStores(init)
  const apiSpy = vi.fn(async (): Promise<SyncApi> => apiFromRpc((fn, a) => server.rpc(fn, a)))
  const engine = createSyncEngine({ api: apiSpy, storage: syncStorage(kv), stores, now: () => clock.t, iterations: ITER, auto: false })
  return { kv, stores, engine, apiSpy, storage: syncStorage(kv) }
}

const card = (id: string, last: number, extra: Partial<SrsCard> = {}) => fsrsCard(id, { last_review: last, reps: 1, state: 2, ...extra })
const pulledItems = (server: ReturnType<typeof createMemoryServer>, from: number) =>
  server.calls.slice(from).filter((c) => c.fn === 'sync_pull').reduce((n, c) => n + c.items, 0)

describe('mã đồng bộ', () => {
  it('đúng bảng ký tự và độ dài theo cấu hình', () => {
    expect(CODE_ALPHABET).not.toMatch(/[01OIL]/)
    for (let i = 0; i < 50; i++) {
      const c = generateCode()
      expect(c).toHaveLength(SYNC_CODE_LENGTH)
      expect([...c].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true)
    }
    expect(generateCode(12)).toHaveLength(12)
  })
  it('không lệch: byte ngoài bội số của bảng bị bỏ', () => {
    let calls = 0
    const rnd = (a: Uint8Array) => (calls++ ? a.fill(0) : a.fill(255))
    expect(generateCode(6, rnd)).toBe('AAAAAA')
  })
  it('chuẩn hóa ô nhập, định dạng, che', () => {
    expect(normalizeCode(' k7q-9xm ')).toBe('K7Q9XM')
    expect(normalizeCode('k7q0o1il9xm')).toBe('K7Q9XM')
    expect(formatCode('K7Q9XM')).toBe('K7Q-9XM')
    expect(formatCode('ABCDEFGHJKMN')).toBe('ABC-DEF-GHJ-KMN')
    expect(maskCode('K7Q9XM')).toBe('K7Q-•••')
  })
  it('nhận phiên bản theo độ dài (sẵn sàng nâng lên 12 ký tự)', () => {
    expect(codeVersionOf('K7Q9XM')).toBe(1)
    expect(codeVersionOf('ABCDEFGHJKMN')).toBe(2)
    expect(codeVersionOf('ABC')).toBeNull()
    expect(currentCodeVersion()).toBe(1)
    expect(currentCodeVersion(12)).toBe(2)
    expect(CODE_VERSIONS[2].length).toBe(12)
  })
})

describe('khóa suy ra và mã hóa', () => {
  it('cùng mã → cùng khóa, khác mã / phiên bản → khác', async () => {
    const a = await deriveStoredKeys('K7Q9XM', 1, ITER)
    const b = await deriveStoredKeys('K7Q9XM', 1, ITER)
    const c = await deriveStoredKeys('K7Q9XN', 1, ITER)
    expect(a).toEqual(b)
    expect(a.groupId).toMatch(/^[0-9a-f]{32}$/)
    expect(c.groupId).not.toBe(a.groupId)
    expect(c.authToken).not.toBe(a.authToken)
    expect((await deriveStoredKeys('K7Q9XM', 2, ITER)).groupId).not.toBe(a.groupId)
    // khóa không chứa mã
    expect(JSON.stringify(a)).not.toContain('K7Q9XM')
  })
  it('mã hóa / giải mã từng mục; sai tên mục hoặc sai khóa → lỗi', async () => {
    const k = await importKeys(await deriveStoredKeys('K7Q9XM', 1, ITER))
    const other = await importKeys(await deriveStoredKeys('ABCDEF', 1, ITER))
    const sk = await serverKey(k, 'srs:n5-1a2b3c4d')
    expect(sk).not.toContain('srs')
    const enc = await encryptItem(k, sk, { k: 'srs:n5-1a2b3c4d', u: 1, v: { x: 1 } })
    expect(enc.data).not.toContain('n5-')
    expect(await decryptItem(k, sk, enc.data, enc.iv)).toEqual({ k: 'srs:n5-1a2b3c4d', u: 1, v: { x: 1 } })
    await expect(decryptItem(k, 'khac', enc.data, enc.iv)).rejects.toThrow()
    await expect(decryptItem(other, sk, enc.data, enc.iv)).rejects.toThrow()
  })
})

describe('gộp mục', () => {
  it('SRS giữ thẻ ôn gần nhất, tombstone xóa trừ khi máy mới hơn', () => {
    const mine = card('a', 500)
    expect(decide({ key: 'srs:a', u: 10, deleted: false, value: card('a', 400) }, mine, 99)).toEqual({ take: false })
    expect(decide({ key: 'srs:a', u: 1, deleted: false, value: card('a', 600) }, mine, 99).take).toBe(true)
    expect(decide({ key: 'srs:a', u: 10, deleted: true }, mine, 5)).toEqual({ take: true })
    expect(decide({ key: 'srs:a', u: 10, deleted: true }, mine, 50)).toEqual({ take: false })
    expect(decide({ key: 'cw:u-1', u: 10, deleted: false, value: {} }, {}, 50)).toEqual({ take: false })
  })
  it('sổ tay: thêm / xóa / thứ tự', () => {
    const s = { ...empty(), notebooks: { books: [...initialState(0).books, { id: 'nb-x', name: 'X', color: 'ai' as const, createdAt: 0, updatedAt: 0 }], items: { default: [], 'nb-x': [] } } }
    const p = applyChanges(s, [
      { key: 'nb:nb-x' },
      { key: 'nb:nb-y', value: { book: { id: 'nb-y', name: 'Y', color: 'beni', createdAt: 1, updatedAt: 1 }, items: [{ ref: 'n5-1', addedAt: 1 }], pos: 0 } },
    ])
    expect(p.notebooks!.books.map((b) => b.id)).toEqual(['nb-y', 'default'])
    expect(p.notebooks!.items['nb-y']).toHaveLength(1)
  })
})

describe('engine (mock RPC)', () => {
  it('chưa bật đồng bộ: không gọi Supabase', async () => {
    const server = createMemoryServer()
    const d = device(server, { cards: { a: card('a', 1) } })
    await d.engine.start()
    await d.engine.sync()
    expect(d.apiSpy).not.toHaveBeenCalled()
    expect(server.calls).toHaveLength(0)
  })

  it('A bật (đẩy toàn bộ) → B nhập mã có dữ liệu cũ → ghi đè; dữ liệu gửi không chứa mã, API key, id thô', async () => {
    const server = createMemoryServer()
    const clock = { t: 1_000_000 }
    const A = device(server, { cards: { a: card('a', 100), b: card('b', 200) }, kana: { あ: { right: 3, wrong: 0, streak: 3, last: 5 } } }, clock)
    A.kv.setItem('jla:ai-key:gemini', 'AIzaSECRET')
    const progress: number[] = []
    const code = await A.engine.enable((done) => progress.push(done))
    expect(code).toHaveLength(6)
    expect(progress.at(-1)).toBeGreaterThan(0)
    const g = [...server.groups.values()][0]
    expect(g.codeVersion).toBe(1)
    const wire = JSON.stringify([...g.items.entries()])
    for (const secret of [code, 'AIzaSECRET', 'srs:a', 'あ', A.storage.keys()!.enc]) expect(wire).not.toContain(secret)
    expect(Object.keys(A.storage.outbox())).toHaveLength(0)

    const B = device(server, { cards: { old: card('old', 1) } }, clock)
    expect((await B.engine.check('ZZZZZZ')).ok).toBe(false)
    const ok = await B.engine.check(code)
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    await B.engine.join(code, ok.stored)
    expect(Object.keys(B.stores.snap.cards).sort()).toEqual(['a', 'b'])
    expect(B.stores.snap.kana.あ.right).toBe(3)
    expect(B.kv.getItem('jla:sync:code')).toBe(code)
  })

  it('mã sai bị đếm, quá 20 lần / 10 phút thì từ chối tạm thời', async () => {
    const server = createMemoryServer()
    const A = device(server)
    const code = await A.engine.enable()
    const B = device(server)
    for (let i = 0; i < LIMITS.failures; i++) expect(await B.engine.check('ABCDEF')).toEqual({ ok: false, error: 'wrong_code' })
    expect(await B.engine.check(code)).toEqual({ ok: false, error: 'rate_limited' })
  })

  it('chỉ gửi mục đổi, chỉ tải rev > lastRev; không có gì mới thì không tải', async () => {
    const server = createMemoryServer()
    const clock = { t: 1_000_000 }
    const cards = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`c${i}`, card(`c${i}`, 10)]))
    const A = device(server, { cards }, clock)
    const code = await A.engine.enable()
    const B = device(server, {}, clock)
    const ok = await B.engine.check(code)
    if (!ok.ok) throw new Error()
    await B.engine.join(code, ok.stored)

    clock.t += 60_000
    A.stores.set({ cards: { ...A.stores.snap.cards, c1: card('c1', clock.t), c2: card('c2', clock.t), c3: card('c3', clock.t) } })
    expect(A.engine.track()).toBe(3)
    const before = server.calls.length
    expect(await A.engine.push()).toBe(3)
    expect(server.calls.slice(before).find((c) => c.fn === 'sync_push')!.items).toBe(3)
    // A không tự tải lại mục của chính mình
    const mark = server.calls.length
    expect(await A.engine.pull()).toBe(0)
    expect(pulledItems(server, mark)).toBe(0)

    const mark2 = server.calls.length
    expect(await B.engine.pull()).toBe(3)
    expect(pulledItems(server, mark2)).toBe(3)
    expect(B.stores.snap.cards.c1.last_review).toBe(clock.t)
    // lần sau không có gì mới: chỉ sync_head
    const mark3 = server.calls.length
    expect(await B.engine.pull()).toBe(0)
    expect(server.calls.slice(mark3).map((c) => c.fn)).toEqual(['sync_head'])
  })

  it('tombstone: xóa ở A thì B xóa theo; sổ tay thêm ở B thì A thấy', async () => {
    const server = createMemoryServer()
    const clock = { t: 1_000_000 }
    const A = device(server, { cards: { a: card('a', 1), b: card('b', 1) } }, clock)
    const code = await A.engine.enable()
    const B = device(server, {}, clock)
    const ok = await B.engine.check(code)
    if (!ok.ok) throw new Error()
    await B.engine.join(code, ok.stored)

    clock.t += 1000
    const nb = B.stores.snap.notebooks
    B.stores.set({ notebooks: { books: [...nb.books, { id: 'nb-new', name: 'Mới', color: 'ai', createdAt: clock.t, updatedAt: clock.t }], items: { ...nb.items, 'nb-new': [{ ref: 'n5-1', addedAt: clock.t }] } } })
    B.engine.track()
    await B.engine.push()
    await A.engine.pull()
    expect(A.stores.snap.notebooks.books.map((b) => b.id)).toContain('nb-new')

    clock.t += 1000
    const { b: _drop, ...rest } = A.stores.snap.cards
    void _drop
    const anb = A.stores.snap.notebooks
    A.stores.set({ cards: rest, notebooks: { books: anb.books.filter((b) => b.id !== 'nb-new'), items: { default: anb.items.default } } })
    A.engine.track()
    await A.engine.push()
    await B.engine.pull()
    expect(Object.keys(B.stores.snap.cards)).toEqual(['a'])
    expect(B.stores.snap.notebooks.books.map((b) => b.id)).toEqual(['default'])
  })

  it('câu ví dụ (wx:): A lưu → B nhận; sửa / xóa ở B → A theo; mục hỏng bị bỏ', async () => {
    const server = createMemoryServer()
    const clock = { t: 1_000_000 }
    const A = device(server, {}, clock)
    const code = await A.engine.enable()
    const B = device(server, {}, clock)
    const ok = await B.engine.check(code)
    if (!ok.ok) throw new Error()
    await B.engine.join(code, ok.stored)

    clock.t += 1000
    const ex = { ja: '水を飲みます。', tr: 'Tôi uống nước.', trLang: 'vi' as const, trBy: 'source' as const, src: 'tatoeba' as const, tid: 123, at: clock.t }
    A.stores.set({ examples: { 'n5-e3d391e7': ex } })
    A.engine.track()
    const pushed = server.calls.length
    await A.engine.push()
    expect(server.calls.slice(pushed).filter((c) => c.fn === 'sync_push').reduce((n, c) => n + c.items, 0)).toBe(1)
    await B.engine.pull()
    expect(B.stores.snap.examples['n5-e3d391e7']).toEqual(ex)

    clock.t += 1000
    B.stores.set({ examples: { 'n5-e3d391e7': { ...ex, tr: 'Uống nước.', src: 'user', at: clock.t } } })
    B.engine.track()
    await B.engine.push()
    await A.engine.pull()
    expect(A.stores.snap.examples['n5-e3d391e7']).toMatchObject({ tr: 'Uống nước.', src: 'user' })

    clock.t += 1000
    B.stores.set({ examples: {} })
    B.engine.track()
    await B.engine.push()
    await A.engine.pull()
    expect(A.stores.snap.examples).toEqual({})

    expect(sanitizeValue('wx:n5-e3d391e7', { ja: '' })).toBeNull()
    expect(sanitizeValue('wx:khong-hop-le', ex)).toBeNull()
    expect(sanitizeValue('wx:n5-e3d391e7', { ...ex, src: 'lạ', trLang: 'fr' })).toMatchObject({ src: 'tatoeba', trLang: 'en' })
  })

  it('xung đột SRS: giữ thẻ ôn gần nhất ở cả hai máy; mục trong outbox mới hơn thắng bản server cũ', async () => {
    const server = createMemoryServer()
    const clock = { t: 1_000_000 }
    const A = device(server, { cards: { a: card('a', 10) } }, clock)
    const code = await A.engine.enable()
    const B = device(server, {}, clock)
    const ok = await B.engine.check(code)
    if (!ok.ok) throw new Error()
    await B.engine.join(code, ok.stored)

    // A ôn trước, B ôn sau (offline), A gửi trước.
    A.stores.set({ cards: { a: card('a', 2000, { reps: 2 }) } })
    B.stores.set({ cards: { a: card('a', 3000, { reps: 5 }) }, srsSettings: { ...SRS_DEFAULTS, newPerDay: 7 } })
    clock.t += 10
    A.engine.track()
    clock.t += 10
    B.engine.track()
    A.stores.set({ srsSettings: { ...SRS_DEFAULTS, newPerDay: 3 } })
    clock.t -= 100 // máy A đặt giờ lệch: sửa cài đặt "cũ hơn" bản đang chờ ở B
    A.engine.track()
    clock.t += 200
    await A.engine.push()
    await B.engine.pull()
    expect(B.stores.snap.cards.a.last_review).toBe(3000)
    expect(B.stores.snap.srsSettings.newPerDay).toBe(7)
    expect(Object.keys(B.storage.outbox())).toEqual(expect.arrayContaining(['srs:a', 'set:srs']))
    await B.engine.push()
    await A.engine.pull()
    expect(A.stores.snap.cards.a.reps).toBe(5)
    expect(A.stores.snap.srsSettings.newPerDay).toBe(7)
  })

  it('lịch sử ôn cùng ngày ở hai máy gộp không trùng', async () => {
    const server = createMemoryServer()
    const clock = { t: new Date(2026, 11, 8, 12).getTime() }
    const e = (id: string, at: number) => ({ id, at, rating: 3 as const, state: 2 as const, elapsed_days: 1, scheduled_days: 3 })
    const A = device(server, { log: [e('a', clock.t - 5000)] }, clock)
    const code = await A.engine.enable()
    const B = device(server, {}, clock)
    const ok = await B.engine.check(code)
    if (!ok.ok) throw new Error()
    await B.engine.join(code, ok.stored)
    A.stores.set({ log: [...A.stores.snap.log, e('x', clock.t - 1000)] })
    B.stores.set({ log: [...B.stores.snap.log, e('y', clock.t - 2000)] })
    A.engine.track()
    B.engine.track()
    await A.engine.push()
    await B.engine.pull()
    await B.engine.push()
    await A.engine.pull()
    expect(A.stores.snap.log.map((x) => x.id)).toEqual(['a', 'y', 'x'])
    expect(B.stores.snap.log.map((x) => x.id)).toEqual(['a', 'y', 'x'])
  })

  it('mục hỏng (giải mã lỗi) bị bỏ qua, dữ liệu đang có giữ nguyên', async () => {
    const server = createMemoryServer()
    const A = device(server, { cards: { a: card('a', 1) } })
    const code = await A.engine.enable()
    const B = device(server, {})
    const ok = await B.engine.check(code)
    if (!ok.ok) throw new Error()
    await B.engine.join(code, ok.stored)
    const g = [...server.groups.values()][0]
    g.items.set('rac', { data: 'xxxx', iv: 'yyyy', deleted: false, rev: ++g.rev })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await B.engine.pull()).toBe(0)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    expect(Object.keys(B.stores.snap.cards)).toEqual(['a'])
  })

  it('xóa dữ liệu trên server: nhóm biến mất, máy quên mã', async () => {
    const server = createMemoryServer()
    const A = device(server, { cards: { a: card('a', 1) } })
    await A.engine.enable()
    await A.engine.deleteServer()
    expect(server.groups.size).toBe(0)
    expect(A.kv.getItem('jla:sync:code')).toBeNull()
    expect(A.stores.snap.cards.a).toBeDefined()
  })

  it('giới hạn server: tối đa 500 mục / lần, mục ≤ 64 KB', async () => {
    const server = createMemoryServer()
    await server.rpc('sync_create', { p_id: 'g', p_auth: 't', p_code_version: 1 })
    const many = Array.from({ length: 501 }, (_, i) => ({ key: `k${i}`, data: 'a', iv: 'b' }))
    expect(await server.rpc('sync_push', { p_id: 'g', p_auth: 't', p_items: many })).toEqual({ error: 'too_many' })
    expect(await server.rpc('sync_push', { p_id: 'g', p_auth: 't', p_items: [{ key: 'k', data: 'x'.repeat(65537), iv: 'b' }] })).toEqual({ error: 'too_large' })
    expect(await server.rpc('sync_create', { p_id: 'g', p_auth: 't', p_code_version: 1 })).toEqual({ error: 'exists' })
  })

  it('collectAll không có dữ liệu riêng của máy (AI, ngôn ngữ, giao diện)', () => {
    const keys = [...collectAll(empty()).keys()]
    expect(keys.every((k) => /^(srs|log|nb|cw|aw|gc|kana|set):/.test(k))).toBe(true)
  })
})
