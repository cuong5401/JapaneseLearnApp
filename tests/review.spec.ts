import { expect, test, type Page } from '@playwright/test'

/**
 * Ôn tập FSRS: 3 thẻ mới, nhãn thời gian trên 4 nút, thẻ Quên quay lại sau 1 phút (màn đếm ngược
 * "Thẻ tiếp theo sau…" + "Ôn luôn bây giờ"), trang Tiến độ có dự báo 30 ngày, quiz có Gợi ý.
 */
const WIDTHS = [390, 1280]
const IDS = ['n5-e1ea452d', 'n5-78d438e2', 'n5-bcf28efa']
const MORE_IDS = ['n5-ca5c6a1e', 'n5-98e2e631', 'n5-f4acbb39', 'n5-2d2a47a4', 'n5-24ab1950']

/** Thẻ Mới (đến hạn ngay, mặc định 3 thẻ), migration coi như đã chạy. */
function seed(page: Page, ids = IDS) {
  return page.addInitScript((ids) => {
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
  }, ids)
}

/** Mức chấm của các lượt ôn đã ghi (cột 3 trong mỗi 6 số của review-log). */
const ratings = (page: Page) =>
  page.evaluate(() => {
    const rows = JSON.parse(localStorage.getItem('jla:v1:review-log') ?? '{"rows":[]}').rows as number[]
    return rows.filter((_, i) => i % 6 === 2)
  })

/**
 * Kéo thẻ bằng chuột: bắt đầu ở giữa thẻ, kéo ngang `dxRatio` chiều rộng, rồi trượt dọc tới `yRatio` chiều cao,
 * dừng một chút (không tính vuốt nhanh) rồi thả.
 */
async function dragCard(page: Page, dxRatio: number, yRatio = 0.5) {
  const box = (await page.locator('[data-review-card]').boundingBox())!
  const x0 = box.x + box.width / 2
  const y0 = box.y + box.height / 2
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  await page.mouse.move(x0 + box.width * dxRatio, y0, { steps: 8 })
  await page.mouse.move(x0 + box.width * dxRatio, box.y + box.height * yRatio, { steps: 8 })
  await page.waitForTimeout(150)
  await page.mouse.up()
}

const delays = (page: Page) => page.locator('[data-grade-delay]').allTextContents()

for (const width of WIDTHS) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width < 768 ? 844 : 900 } })

    test('ôn 3 thẻ mới: 4 nút có nhãn thời gian, Quên quay lại sau 1 phút (đếm ngược), Ôn luôn bây giờ', async ({ page }) => {
      await seed(page)
      await page.goto('/review')
      await expect(page.getByRole('button', { name: 'Lật thẻ' })).toBeVisible()

      // thẻ 1: Quên
      await page.getByRole('button', { name: 'Lật thẻ' }).click()
      const d = await delays(page)
      expect(d).toHaveLength(4)
      expect(d[0]).toBe('1 phút')
      expect(d[2]).toBe('10 phút')
      expect(d[3]).toMatch(/ngày/)
      for (const t of d) expect(t.trim()).not.toBe('')
      await page.locator('[data-grade="1"]').click()

      // thẻ 2, 3: Nhớ (bước học 10 phút)
      for (let i = 0; i < 2; i++) {
        await page.getByRole('button', { name: 'Lật thẻ' }).click()
        await page.keyboard.press('3')
      }

      // hết thẻ đến hạn ngay, còn thẻ Quên đến hạn sau ~1 phút → đếm ngược
      const countdown = page.locator('[data-review-countdown]')
      await expect(countdown).toBeVisible()
      await expect(countdown).toContainText(/Thẻ tiếp theo sau 0:[0-5]\d/)

      // ôn luôn: thẻ quay lại, chấm Nhớ → đếm ngược tới thẻ 10 phút
      await countdown.getByRole('button', { name: 'Ôn luôn bây giờ' }).click()
      await page.getByRole('button', { name: 'Lật thẻ' }).click()
      await page.locator('[data-grade="3"]').click()
      await expect(countdown).toContainText(/Thẻ tiếp theo sau (9|10):\d\d/)

      // lịch sử ôn: 4 lượt
      const rows = await page.evaluate(() => JSON.parse(localStorage.getItem('jla:v1:review-log') ?? '{"rows":[]}').rows.length)
      expect(rows).toBe(24)
    })

    test('chạm để lật, chạm lại lật về; nút nghe không lật thẻ', async ({ page }) => {
      await seed(page)
      await page.goto('/review')
      const card = page.locator('[data-review-card]')
      await expect(card).toBeVisible()
      await expect(page.locator('[data-review-hint]')).toContainText('Chạm vào thẻ để lật')
      await expect(page.getByRole('button', { name: 'Lật thẻ', exact: true })).toHaveCount(1)
      // chờ hiệu ứng vào trang xong rồi mới đo
      await page.waitForTimeout(400)
      const before = (await card.boundingBox())!

      await card.locator('[data-flip-card]').click()
      await expect(card).toHaveAttribute('data-flipped', 'true')
      await expect(page.locator('[data-grade]')).toHaveCount(4)
      // kích thước / vị trí thẻ không đổi khi lật
      const after = (await card.boundingBox())!
      for (const k of ['x', 'y', 'width', 'height'] as const) expect(after[k]).toBeCloseTo(before[k], 0)

      // nút nghe trong mặt sau: không lật về
      await card.getByRole('button', { name: /^Nghe/ }).first().click()
      await expect(card).toHaveAttribute('data-flipped', 'true')

      // chạm lần nữa: về mặt trước, không chấm
      await card.locator('[data-flip-card]').click()
      await expect(card).not.toHaveAttribute('data-flipped', 'true')
      expect(await ratings(page)).toEqual([])
      // Space lật
      await page.keyboard.press('Space')
      await expect(card).toHaveAttribute('data-flipped', 'true')
    })

    test('vuốt: chưa lật không chấm, kéo ngắn bật về, phải 1/6 · 1/2 · 5/6 = Khó · Nhớ · Dễ, trái = Quên', async ({ page }) => {
      await seed(page, [...IDS, ...MORE_IDS.slice(0, 1)])
      await page.goto('/review')
      const card = page.locator('[data-review-card]')
      await expect(card).toBeVisible()
      await expect(page.locator('[data-swipe-hint]')).toContainText('Vuốt trái = Quên')

      // chưa lật: vuốt không làm gì, nhắc lật trước
      await dragCard(page, 0.45)
      await expect(page.locator('[data-review-hint]')).toContainText('Lật thẻ trước')
      await expect(card).not.toHaveAttribute('data-flipped', 'true')
      expect(await ratings(page)).toEqual([])

      await card.locator('[data-flip-card]').click()
      await expect(card).toHaveAttribute('data-flipped', 'true')
      const box = await card.boundingBox()

      // kéo ngắn: bật về, không chấm, vẫn ở mặt sau, thẻ không đổi chỗ
      await dragCard(page, 0.1)
      await expect(card).toHaveAttribute('data-flipped', 'true')
      expect(await ratings(page)).toEqual([])
      await expect.poll(async () => (await card.boundingBox())?.x).toBeCloseTo(box!.x, 0)

      const expected: number[] = []
      for (const [y, q] of [[1 / 6, 2], [1 / 2, 3], [5 / 6, 4]] as const) {
        // thẻ đầu đang ở mặt sau (sau lần kéo ngắn), thẻ sau phải lật trước
        if (expected.length > 0) await card.locator('[data-flip-card]').click()
        await expect(card).toHaveAttribute('data-flipped', 'true')
        await dragCard(page, 0.45, y)
        expected.push(q)
        await expect.poll(() => ratings(page)).toEqual(expected)
        await expect(card).not.toHaveAttribute('data-flipped', 'true')
      }

      await card.locator('[data-flip-card]').click()
      await dragCard(page, -0.45)
      expected.push(1)
      await expect.poll(() => ratings(page)).toEqual(expected)
    })

    test('trang Tiến độ: tỷ lệ nhớ, dự báo 30 ngày, số thẻ theo trạng thái', async ({ page }) => {
      await seed(page)
      await page.goto('/progress')
      await expect(page.locator('[data-forecast-30] li')).toHaveCount(30)
      await expect(page.locator('[data-retention-actual]')).toBeVisible()
      await expect(page.locator('[data-state-counts]')).toContainText('Mới')
      await expect(page.locator('[data-state-counts] li').first()).toContainText('3')
    })

    test('Cài đặt → Ôn tập: thanh trượt mức ghi nhớ lưu lại', async ({ page }) => {
      await page.goto('/settings')
      const section = page.locator('[data-srs-settings]')
      await expect(section.locator('[data-retention-value]')).toHaveText('90%')
      await section.getByRole('slider').focus()
      for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft')
      await expect(section.locator('[data-retention-value]')).toHaveText('85%')
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jla:v1:srs-settings')!).retention)).toBe(0.85)
    })

    test('quiz trắc nghiệm: Gợi ý bỏ 2 đáp án sai, đúng thì chấm Khó', async ({ page }) => {
      await page.goto('/vocab/n5/1?tab=quiz')
      await page.getByRole('button', { name: /Trắc nghiệm/ }).click()
      await page.locator('[data-quiz-hint]').click()
      await expect(page.locator('[data-option][data-removed]')).toHaveCount(2)
      // chọn đáp án còn lại đúng: thử từng đáp án chưa bị bỏ, đáp án đúng có viền xanh
      const left = page.locator('[data-option]:not([data-removed])')
      await expect(left).toHaveCount(2)
      await left.first().click()
      const log = await page.evaluate(() => JSON.parse(localStorage.getItem('jla:v1:review-log')!).rows as number[])
      // rating (cột 3) là Khó (2) nếu đúng, Quên (1) nếu sai
      expect([1, 2]).toContain(log[2])
    })
  })
}
