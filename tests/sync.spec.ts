import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { createMemoryServer, type MemoryServer } from '../src/lib/sync/memoryServer'

/**
 * Đồng bộ giữa 2 máy (2 browser context) với Supabase giả: playwright.config.ts đặt VITE_SUPABASE_URL = https://sync-mock.test,
 * mọi request tới đó được chặn bằng route và trả lời bằng memoryServer (cùng ngữ nghĩa với supabase/migrations/001_sync.sql).
 */
const MOCK = 'https://sync-mock.test'
const IDS = ['n5-e1ea452d', 'n5-78d438e2', 'n5-bcf28efa']
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET, OPTIONS' }

type Call = { who: string; fn: string; items: number }

async function connect(ctx: BrowserContext, server: MemoryServer, who: string, calls: Call[]) {
  await ctx.route(`${MOCK}/**`, async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const fn = new URL(req.url()).pathname.split('/').pop()!
    const args = req.postDataJSON() as Record<string, unknown>
    const res = await server.rpc(fn, args)
    const items = fn === 'sync_pull' ? ((res.items as unknown[] | undefined)?.length ?? 0) : fn === 'sync_push' ? ((args.p_items as unknown[]).length ?? 0) : 0
    calls.push({ who, fn, items })
    return route.fulfill({ status: 200, headers: CORS, json: res })
  })
}

/** Máy có sẵn dữ liệu: thẻ Mới đến hạn ngay (chỉ đặt lần đầu mở trang). */
function seedCards(page: Page, ids: string[]) {
  return page.addInitScript((ids) => {
    if (localStorage.getItem('jla:test-seeded')) return
    localStorage.setItem('jla:test-seeded', '1')
    const now = Date.now()
    const cards = Object.fromEntries(
      ids.map((id, i) => [id, { id, due: now - 1000 + i, stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0, reps: 0, lapses: 0, state: 0, last_review: 0, learning_steps: 0 }]),
    )
    localStorage.setItem('jla:v1:cards', JSON.stringify(cards))
    localStorage.setItem('jla:v1:migrations', JSON.stringify(['radical-kangxi', 'fsrs']))
    localStorage.setItem('jla:v1:srs-settings', JSON.stringify({ fuzz: false }))
  }, ids)
}

const cardsOf = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('jla:v1:cards') ?? '{}') as Record<string, { reps: number }>)
const count = (calls: Call[], who: string, fn: string) => calls.filter((c) => c.who === who && c.fn === fn).length

async function syncNow(page: Page, calls: Call[], who: string) {
  const before = count(calls, who, 'sync_head')
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Đồng bộ ngay' }).click()
  await expect.poll(() => count(calls, who, 'sync_head')).toBeGreaterThan(before)
  await expect(page.locator('[data-sync-status]')).toHaveAttribute('data-sync-status', 'idle')
}

test.use({ viewport: { width: 1280, height: 900 } })

test('A bật → B nhập mã (ghi đè dữ liệu cũ) → A ôn 3 thẻ → B chỉ tải phần đổi → sổ tay thêm / xóa hai chiều', async ({ browser }) => {
  test.setTimeout(120_000)
  const server = createMemoryServer()
  const calls: Call[] = []
  const ctxA = await browser.newContext()
  const ctxB = await browser.newContext()
  await connect(ctxA, server, 'A', calls)
  await connect(ctxB, server, 'B', calls)
  const A = await ctxA.newPage()
  const B = await ctxB.newPage()
  await seedCards(A, IDS)
  await seedCards(B, ['n5-ca5c6a1e'])

  // A: máy đầu tiên bật đồng bộ → hiện mã
  await A.goto('/settings')
  await A.getByRole('button', { name: 'Bật đồng bộ' }).click()
  const codeEl = A.locator('[data-sync-created] [data-sync-code]')
  await expect(codeEl).toHaveText(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/, { timeout: 30_000 })
  await expect(A.getByText('Ai có mã đều xem và sửa được dữ liệu học của bạn.')).toBeVisible()
  const code = (await codeEl.textContent())!
  expect(count(calls, 'A', 'sync_push')).toBeGreaterThan(0)
  // dữ liệu trên server đã mã hóa: không có id thẻ, không có mã
  const wire = JSON.stringify([...[...server.groups.values()][0].items.entries()])
  expect(wire).not.toContain(IDS[0])
  expect(wire).not.toContain(code.replace('-', ''))
  await A.getByRole('button', { name: 'Xong' }).click()

  // B: có dữ liệu cũ → nhập mã sai báo lỗi → mã đúng → xác nhận ghi đè
  await B.goto('/settings')
  await B.getByRole('button', { name: 'Nhập mã đồng bộ' }).click()
  const input = B.getByRole('textbox', { name: 'Mã đồng bộ' })
  await input.fill('zzz zzz')
  await expect(input).toHaveValue('ZZZ-ZZZ')
  await B.getByRole('button', { name: 'Kết nối', exact: true }).click()
  await expect(B.getByRole('alert')).toContainText('Mã không đúng', { timeout: 30_000 })
  await input.fill(code.toLowerCase())
  await B.getByRole('button', { name: 'Kết nối', exact: true }).click()
  const dialog = B.getByRole('alertdialog')
  await expect(dialog).toContainText('Dữ liệu học trên máy này sẽ bị thay bằng dữ liệu đồng bộ. Tiếp tục?', { timeout: 30_000 })
  await expect(dialog.getByRole('button', { name: 'Xuất tiến độ ra file trước' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Tiếp tục' }).click()
  await expect(B.locator('[data-sync-status]')).toBeVisible()
  await expect.poll(async () => Object.keys(await cardsOf(B)).sort()).toEqual([...IDS].sort())

  // A ôn 3 thẻ rồi đồng bộ
  await A.goto('/review')
  for (let i = 0; i < 3; i++) {
    await A.getByRole('button', { name: 'Lật thẻ' }).click()
    await A.keyboard.press('3')
  }
  await expect(A.locator('[data-review-countdown]')).toBeVisible()
  const pushesBefore = calls.filter((c) => c.who === 'A' && c.fn === 'sync_push').length
  await syncNow(A, calls, 'A')
  const pushes = calls.filter((c) => c.who === 'A' && c.fn === 'sync_push').slice(pushesBefore)
  // 3 thẻ + 1 mục lịch sử ôn của ngày hôm nay
  expect(pushes.reduce((n, c) => n + c.items, 0)).toBe(4)

  // B mở lại app: chỉ tải đúng phần đổi
  const pullMark = calls.length
  await B.goto('/')
  await expect.poll(() => calls.slice(pullMark).filter((c) => c.who === 'B' && c.fn === 'sync_head').length).toBeGreaterThan(0)
  await expect.poll(async () => Object.entries(await cardsOf(B)).filter(([id, c]) => IDS.includes(id) && c.reps > 0).length).toBe(3)
  const pulled = calls.slice(pullMark).filter((c) => c.who === 'B' && c.fn === 'sync_pull')
  expect(pulled.reduce((n, c) => n + c.items, 0)).toBe(4)

  // B thêm sổ tay → A thấy
  await B.goto('/notebooks')
  await B.getByRole('button', { name: '+ Tạo sổ tay' }).click()
  await B.getByRole('textbox', { name: 'Tên sổ tay' }).fill('Sổ đồng bộ')
  await B.getByRole('button', { name: 'Tạo sổ', exact: true }).click()
  await expect(B.getByText('Sổ đồng bộ')).toBeVisible()
  await syncNow(B, calls, 'B')
  await A.goto('/notebooks')
  await expect(A.getByText('Sổ đồng bộ')).toBeVisible()

  // A xóa sổ → B mất sổ
  await A.getByRole('button', { name: /Sổ đồng bộ/ }).filter({ hasText: 'Sửa' }).click()
  await A.getByRole('button', { name: 'Xóa sổ' }).click()
  await A.getByRole('button', { name: 'Xóa', exact: true }).click()
  await expect(A.getByText('Sổ đồng bộ')).toHaveCount(0)
  await syncNow(A, calls, 'A')
  await B.goto('/notebooks')
  await expect(B.getByRole('heading', { name: 'Sổ tay' }).first()).toBeVisible()
  await expect.poll(() => B.getByText('Sổ đồng bộ').count()).toBe(0)

  // Trang Cá nhân có biểu tượng trạng thái đồng bộ
  await B.goto('/me')
  await expect(B.locator('[data-sync-icon]')).toBeVisible()

  await ctxA.close()
  await ctxB.close()
})

test('chưa bật đồng bộ: không request nào tới Supabase, không tải thư viện Supabase', async ({ page }) => {
  const hits: string[] = []
  page.on('request', (r) => {
    if (r.url().startsWith(MOCK) || /supabase/i.test(r.url())) hits.push(r.url())
  })
  await seedCards(page, IDS)
  for (const path of ['/', '/learn', '/review', '/notebooks', '/me', '/settings']) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
  }
  // Mục đồng bộ hiện (bản có cấu hình) nhưng chưa bật
  await expect(page.getByRole('button', { name: 'Bật đồng bộ' })).toBeVisible()
  await expect(page.locator('[data-sync-icon]')).toHaveCount(0)
  expect(hits).toEqual([])
})
