import { expect, test, type Page } from '@playwright/test'

/**
 * Vuốt chấm ở trang Ôn tập bằng thao tác chạm thật (Chromium, CDP): kéo phải rồi trượt xuống 5/6 → Dễ,
 * trang không cuộn trong lúc kéo. WebKit trên Playwright không có thao tác kéo chạm nên bỏ qua.
 */
const IDS = ['n5-e1ea452d', 'n5-78d438e2']

async function seed(page: Page) {
  await page.addInitScript((ids) => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    const now = Date.now()
    const cards = Object.fromEntries(
      ids.map((id, i) => [
        id,
        { id, due: now - 1000 + i, stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0, reps: 0, lapses: 0, state: 0, last_review: 0, learning_steps: 0 },
      ]),
    )
    localStorage.setItem('jla:v1:cards', JSON.stringify(cards))
    localStorage.setItem('jla:v1:migrations', JSON.stringify(['radical-kangxi', 'fsrs']))
    localStorage.setItem('jla:v1:srs-settings', JSON.stringify({ fuzz: false }))
  }, IDS)
}

test('chạm: lật thẻ, vuốt phải rồi trượt xuống → Dễ, trang không cuộn', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Cần CDP để giả lập kéo chạm')
  await seed(page)
  await page.goto('/review')
  const card = page.locator('[data-review-card]')
  await card.locator('[data-flip-card]').tap()
  await expect(card).toHaveAttribute('data-flipped', 'true')

  const box = (await card.boundingBox())!
  const scrollBefore = await page.evaluate(() => window.scrollY)
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  const x0 = box.x + box.width / 2
  const y0 = box.y + box.height / 2
  await touch('touchStart', x0, y0)
  for (let i = 1; i <= 8; i++) await touch('touchMove', x0 + (box.width * 0.45 * i) / 8, y0)
  // ô Dễ sáng khi ngón tay xuống phần dưới
  for (let i = 1; i <= 8; i++) await touch('touchMove', x0 + box.width * 0.45, y0 + (box.height * (5 / 6 - 1 / 2) * i) / 8)
  await expect(page.locator('[data-swipe-zone="4"]')).toHaveAttribute('data-active', 'true')
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore)
  await page.waitForTimeout(150)
  await touch('touchEnd', 0, 0)

  await expect
    .poll(() =>
      page.evaluate(() => (JSON.parse(localStorage.getItem('jla:v1:review-log') ?? '{"rows":[]}').rows as number[]).filter((_, i) => i % 6 === 2)),
    )
    .toEqual([4])
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore)
})
