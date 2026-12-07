import { expect, test, type Page } from '@playwright/test'

/**
 * "Tạo sổ tay theo chủ đề bằng AI" với nhà cung cấp giả (mock, chỉ có ở bản dev).
 * Mock trả 8 từ hợp lệ (水, 料理, お茶 có trong N5; 注文 trong Từ ghép; メニュー, 割り勘, お冷, 取り皿 là từ mới)
 * + 1 mục trùng + 1 mục cách đọc romaji; "Tìm thêm" trả 5 từ khác (箸, 乾杯 N5; 大盛り N1; お通し, デザート mới).
 */
const WIDTHS = [390, 1280]

const useMock = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem('jla:v1:ai-settings', JSON.stringify({ provider: 'mock' }))
    localStorage.setItem('jla:v1:migrations', JSON.stringify(['radical-kangxi', 'fsrs']))
  })

const rows = (page: Page) => page.locator('[data-topic-row]')
const row = (page: Page, word: string) => page.locator(`[data-topic-row="${word}"]`)

async function findWords(page: Page) {
  await page.getByRole('button', { name: 'Nhà hàng, gọi món' }).click()
  await expect(page.locator('#topic-input')).toHaveValue('Nhà hàng, gọi món')
  await page.getByRole('button', { name: 'Tìm từ', exact: true }).click()
  await expect(rows(page)).toHaveCount(8)
  await expect(page.getByRole('button', { name: 'Tìm từ', exact: true })).toBeEnabled()
}

for (const width of WIDTHS) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width < 768 ? 844 : 900 } })

    test('tạo chủ đề "Nhà hàng" → bỏ chọn 3 từ → lưu sổ mới → học flashcard', async ({ page }) => {
      await useMock(page)
      await page.goto('/notebooks')
      await page.locator('[data-topic-link]').click()
      await expect(page).toHaveURL(/\/notebooks\/ai-topic$/)
      await findWords(page)

      // đối chiếu: có trong Kotonoha (kèm cấp) / từ mới; mục romaji bị loại, mục trùng bị gộp
      await expect(row(page, '水').locator('[data-badge="kotonoha"]')).toHaveText('Có trong Kotonoha · N5')
      await expect(row(page, '注文').locator('[data-badge="kotonoha"]')).toHaveText('Có trong Kotonoha · Từ ghép')
      await expect(row(page, '割り勘').locator('[data-badge="new"]')).toBeVisible()
      await expect(row(page, 'レストラン')).toHaveCount(0)
      // từ có trong Kotonoha dùng nghĩa của dữ liệu
      await expect(row(page, '水')).toContainText('Nước')
      await expect(page.locator('[data-selected-count]')).toHaveText('Đã chọn 8/8')

      // lọc nhanh
      const filter = page.getByRole('radiogroup', { name: 'Lọc từ' })
      await filter.getByRole('radio', { name: /^Từ mới/ }).click()
      await expect(rows(page)).toHaveCount(4)
      await filter.getByRole('radio', { name: /^Có trong Kotonoha/ }).click()
      await expect(rows(page)).toHaveCount(4)
      await filter.getByRole('radio', { name: 'Tất cả' }).click()

      // sửa nghĩa một từ mới trước khi lưu
      await page.getByRole('button', { name: 'Sửa 割り勘' }).click()
      const editor = row(page, '割り勘').locator('[data-row-editor]')
      await editor.getByLabel('Nghĩa').fill('chia đều tiền')
      await editor.getByRole('button', { name: 'Xong' }).click()
      await expect(row(page, '割り勘')).toContainText('chia đều tiền')

      // bỏ chọn 3 từ
      for (const w of ['メニュー', 'お冷', 'お茶']) await page.getByRole('checkbox', { name: `Chọn ${w}` }).uncheck()
      await expect(page.locator('[data-selected-count]')).toHaveText('Đã chọn 5/8')

      // lưu vào sổ mới (tên mặc định = chủ đề)
      const save = page.locator('[data-topic-save]')
      await expect(save.getByLabel('Tên sổ tay')).toHaveValue('Nhà hàng, gọi món')
      await save.getByRole('button', { name: 'Lưu 5 từ' }).click()
      await expect(page).toHaveURL(/\/notebooks\/nb-[a-z0-9]+$/)
      const toast = page.locator('[data-toast]')
      await expect(toast).toContainText('Đã thêm 5 từ vào sổ "Nhà hàng, gọi món"')

      const stored = await page.evaluate(() => ({
        custom: Object.values(JSON.parse(localStorage.getItem('jla:v1:custom-words') ?? '{}')) as { id: string; word: string; meaning: string; src: string }[],
        books: JSON.parse(localStorage.getItem('jla:v1:notebooks')!) as { books: { id: string; name: string }[]; items: Record<string, { ref: string }[]> },
      }))
      // từ mới vào kho "Từ của tôi" (u-…), từ có sẵn lưu id dữ liệu
      expect(stored.custom.map((w) => w.word).sort()).toEqual(['割り勘', '取り皿'].sort())
      expect(stored.custom.find((w) => w.word === '割り勘')).toMatchObject({ meaning: 'chia đều tiền', src: 'ai' })
      const book = stored.books.books.find((b) => b.name === 'Nhà hàng, gọi món')!
      const refs = stored.books.items[book.id].map((x) => x.ref)
      expect(refs).toHaveLength(5)
      expect(refs).toContain('n5-e3d391e7')
      expect(refs.filter((r) => /^u-[0-9a-f]{8}$/.test(r))).toHaveLength(2)

      // Học ngay → flashcard của sổ
      await toast.getByRole('link', { name: 'Học ngay' }).click()
      await expect(page).toHaveURL(/\?bai=1&mode=flashcards$/)
      await expect(page.locator('[data-flashcard-top]')).toBeVisible()
    })

    test('thêm từ bằng AI vào sổ có sẵn: "Đã có trong sổ", Tìm thêm, nháp còn sau khi tải lại, từ mới tìm kiếm được', async ({ page }) => {
      await useMock(page)
      // sổ "Từ khó" đã có 水 (ghi một lần, tải lại trang không ghi đè)
      await page.addInitScript(() => {
        if (sessionStorage.getItem('seeded')) return
        sessionStorage.setItem('seeded', '1')
        localStorage.setItem(
          'jla:v1:notebooks',
          JSON.stringify({ books: [{ id: 'default', name: 'Từ khó', color: 'kihada', createdAt: 1, updatedAt: 1 }], items: { default: [{ ref: 'n5-e3d391e7', addedAt: 1 }] } }),
        )
      })
      await page.goto('/notebooks/default')
      await page.locator('[data-topic-link]').click()
      await expect(page).toHaveURL(/\/notebooks\/ai-topic\?so=default$/)
      await expect(page.getByRole('heading', { name: 'Thêm từ bằng AI' })).toBeVisible()
      await findWords(page)

      await expect(row(page, '水')).toContainText('Đã có trong sổ')
      await expect(page.getByRole('checkbox', { name: 'Chọn 水' })).toBeDisabled()
      await expect(page.locator('[data-selected-count]')).toHaveText('Đã chọn 7/8')

      // xóa hẳn một dòng, tìm thêm (không lặp từ đã có)
      await page.getByRole('button', { name: 'Xóa メニュー khỏi danh sách' }).click()
      await expect(rows(page)).toHaveCount(7)
      await page.locator('[data-topic-more]').click()
      await expect(rows(page)).toHaveCount(12)
      await expect(row(page, '大盛り').locator('[data-badge="kotonoha"]')).toHaveText('Có trong Kotonoha · N1')

      // nháp: tải lại vẫn còn danh sách
      await page.reload()
      await expect(rows(page)).toHaveCount(12)
      await expect(page.locator('[data-selected-count]')).toHaveText('Đã chọn 11/12')

      await page.locator('[data-topic-save]').getByRole('button', { name: 'Lưu 11 từ' }).click()
      await expect(page).toHaveURL(/\/notebooks\/default$/)
      await expect(page.locator('[data-toast]')).toContainText('Đã thêm 11 từ vào sổ')

      // tìm kiếm toàn app thấy từ mới
      await page.keyboard.press('/')
      const dialog = page.getByRole('dialog', { name: 'Tìm kiếm' })
      await dialog.getByRole('combobox').or(dialog.getByRole('textbox')).first().fill('取り皿')
      await expect(dialog).toContainText('đĩa chia thức ăn')
      await expect(dialog).toContainText('Từ của tôi')
    })

    test('chưa có API key: hướng dẫn + nút mở Cài đặt', async ({ page }) => {
      await page.goto('/notebooks/ai-topic')
      await expect(page.locator('[data-ai-setup]')).toBeVisible()
      await page.getByRole('link', { name: 'Mở Cài đặt' }).click()
      await expect(page).toHaveURL(/\/settings/)
    })

    test('JSON lỗi: báo lỗi rõ ràng, giữ phần đã nhận', async ({ page }) => {
      await useMock(page)
      await page.goto('/notebooks/ai-topic')
      await page.locator('#topic-input').fill('Nhà hàng #badjson')
      await page.getByRole('button', { name: 'Tìm từ', exact: true }).click()
      await expect(page.locator('[data-topic-error]')).toContainText('AI trả về dữ liệu lỗi')
      await expect(rows(page)).toHaveCount(1)
    })
  })
}
