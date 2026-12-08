import { expect, test, type Page } from '@playwright/test'

/**
 * Nhập từ vựng (`/notebooks/import`): sao chép hướng dẫn, dán văn bản kiểu AI trả về (lời dẫn, khối ```, # tên, dòng >, dòng lỗi),
 * xem trước đúng trạng thái, nhập vào sổ mới, mở sổ, học flashcard. Chọn file .txt điền vào ô dán.
 * `IMPORT_SHOTS=<thư mục>`: chụp màn soạn / xem trước / kết quả ở từng chiều rộng.
 */
const WIDTHS = [390, 1280]

const SAMPLE = [
  'Đây là danh sách từ vựng bạn yêu cầu:',
  '```',
  '# Công việc văn phòng',
  '水 | みず | nước | thủy',
  '名刺入れ | めいしいれ | hộp đựng danh thiếp',
  '> 名刺入れを買いました。 | Tôi đã mua hộp đựng danh thiếp.',
  '根回し ｜ ねまわし ｜ vận động trước ｜ căn hồi',
  '会議 | kaigi | cuộc họp',
  '割り勘 | わりかん | chia đều tiền (bản mới)',
  '```',
  'Chúc bạn học tốt!',
].join('\n')

const seed = (page: Page) =>
  page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('jla:v1:migrations', JSON.stringify(['radical-kangxi', 'fsrs']))
    // một từ đã có trong "Từ của tôi" (id = u-FNV1a("割り勘|わりかん"), tính trong trang)
    const fnv = (s: string) => {
      let h = 0x811c9dc5
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
      return h.toString(16).padStart(8, '0')
    }
    const id = `u-${fnv('割り勘|わりかん')}`
    localStorage.setItem('jla:test-mine-id', id)
    localStorage.setItem(
      'jla:v1:custom-words',
      JSON.stringify({ [id]: { id, word: '割り勘', reading: 'わりかん', meaning: 'chia tiền', hanViet: '', src: 'ai', addedAt: 1, updatedAt: 1 } }),
    )
  })

const shot = async (page: Page, name: string) => {
  const dir = process.env.IMPORT_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
}

const row = (page: Page, word: string) => page.locator(`[data-import-row="${word}"]`)

for (const width of WIDTHS) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width < 768 ? 844 : 900 } })

    test('sao chép hướng dẫn → dán → xem trước → nhập sổ mới → mở sổ → học flashcard', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await seed(page)
      await page.goto('/notebooks')
      await page.locator('[data-import-link]').click()
      await expect(page).toHaveURL(/\/notebooks\/import$/)
      await expect(page.getByRole('link', { name: /Sổ tay/ }).first()).toBeVisible()

      // Sao chép hướng dẫn định dạng
      await expect(page.getByText('Sao chép đoạn này gửi kèm cho AI bất kỳ, rồi dán kết quả vào ô bên dưới.')).toBeVisible()
      await page.locator('[data-copy-instructions]').click()
      await expect(page.locator('[data-toast]')).toContainText('Đã sao chép')
      const clip = await page.evaluate(() => navigator.clipboard.readText())
      expect(clip).toContain('Hãy xuất danh sách từ vựng tiếng Nhật theo đúng định dạng sau')
      expect(clip).toContain('締め切り | しめきり | hạn chót')

      // Dán → Xem trước
      await page.getByRole('textbox', { name: 'Danh sách từ vựng' }).fill(SAMPLE)
      await shot(page, `import-edit-${width}`)
      await page.locator('[data-import-preview]').click()
      await expect(page.locator('[data-import-row]')).toHaveCount(5)
      await expect(page.getByText('Đã bỏ qua 4 dòng không phải từ vựng.')).toBeVisible()
      await expect(row(page, '水').locator('[data-badge="kotonoha"]')).toHaveText('Có sẵn trong Kotonoha · N5')
      await expect(row(page, '名刺入れ').locator('[data-badge="new"]')).toHaveText('Mới')
      await expect(row(page, '名刺入れ')).toContainText('名刺入れを買いました。')
      await expect(row(page, '根回し').locator('[data-badge="new"]')).toBeVisible()
      await expect(row(page, '会議').locator('[data-badge="error"]')).toHaveText('Lỗi (dòng 8): cách đọc phải là hiragana hoặc katakana')
      await expect(row(page, '会議').getByRole('checkbox')).toBeDisabled()
      await expect(row(page, '割り勘').locator('[data-badge="mine"]')).toHaveText('Đã có trong Từ của tôi')
      await expect(page.locator('[data-selected-count]')).toHaveText('Đã chọn 4/5')

      // Từ đã có: chọn Cập nhật; bỏ tick 根回し
      await row(page, '割り勘').getByRole('radio', { name: 'Cập nhật' }).click()
      await page.getByRole('checkbox', { name: 'Chọn 根回し' }).uncheck()
      await expect(page.locator('[data-selected-count]')).toHaveText('Đã chọn 3/5')
      await shot(page, `import-preview-${width}`)

      // Sổ đích: sổ mới, tên mặc định = dòng #
      const target = page.locator('[data-import-target]')
      await expect(target.getByLabel('Tên sổ tay')).toHaveValue('Công việc văn phòng')
      await target.getByRole('button', { name: 'Nhập 3 từ' }).click()

      await expect(page.locator('[data-import-done]')).toContainText('Đã nhập vào sổ "Công việc văn phòng"')
      await expect(page.locator('[data-import-summary]')).toHaveText('1 từ mới, 2 từ có sẵn, 2 bỏ qua')
      await shot(page, `import-done-${width}`)

      const stored = await page.evaluate(() => ({
        mine: localStorage.getItem('jla:test-mine-id')!,
        custom: JSON.parse(localStorage.getItem('jla:v1:custom-words') ?? '{}') as Record<string, { word: string; meaning: string; src: string; example?: { ja: string; vi: string }; topic?: string }>,
        nb: JSON.parse(localStorage.getItem('jla:v1:notebooks')!) as { books: { id: string; name: string }[]; items: Record<string, { ref: string; examples?: { ja: string; tr: string; src: string }[] }[]> },
      }))
      const meishiire = Object.values(stored.custom).find((w) => w.word === '名刺入れ')!
      expect(meishiire).toMatchObject({ src: 'import', topic: 'Công việc văn phòng', example: { ja: '名刺入れを買いました。', vi: 'Tôi đã mua hộp đựng danh thiếp.' } })
      expect(Object.values(stored.custom).some((w) => w.word === '根回し')).toBe(false)
      expect(stored.custom[stored.mine]).toMatchObject({ meaning: 'chia đều tiền (bản mới)', src: 'import' })
      const book = stored.nb.books.find((b) => b.name === 'Công việc văn phòng')!
      const items = stored.nb.items[book.id]
      expect(items.map((it) => it.ref)).toEqual(['n5-e3d391e7', expect.stringMatching(/^u-[0-9a-f]{8}$/), stored.mine])
      expect(items[1].examples).toEqual([{ ja: '名刺入れを買いました。', tr: 'Tôi đã mua hộp đựng danh thiếp.', src: 'import' }])

      // Không tràn ngang
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

      // Mở sổ tay → thấy từ → học flashcard
      await page.getByRole('link', { name: 'Mở sổ tay' }).click()
      await expect(page).toHaveURL(new RegExp(`/notebooks/${book.id}$`))
      await expect(page.getByText('名刺入れ').first()).toBeVisible()
      await expect(page.getByText('名刺入れを買いました。')).toBeVisible()
      await page.goto(`/notebooks/${book.id}?bai=1&mode=flashcards`)
      await expect(page.locator('[data-flashcard-top]')).toBeVisible()
      await page.locator('[data-flashcard-top] [data-flip-card]').click()

      // Chi tiết từ tự nhập: nhãn "Tự nhập"
      await page.goto(`/word/${items[1].ref}`)
      await expect(page.locator('[data-custom-word]')).toContainText('Tự nhập')
    })

    test('chọn file .txt điền vào ô dán; văn bản không có từ thì báo', async ({ page }) => {
      await seed(page)
      await page.goto('/notebooks/import')
      const box = page.getByRole('textbox', { name: 'Danh sách từ vựng' })
      await box.fill('chỉ là lời dẫn, không có từ nào')
      await page.locator('[data-import-preview]').click()
      await expect(page.getByRole('alert')).toHaveText('Không tìm thấy dòng từ vựng nào.')

      await page.locator('[data-import-file]').setInputFiles({ name: 'tu.txt', mimeType: 'text/plain', buffer: Buffer.from('﻿# Từ file\r\n犬 | いぬ | con chó\r\n', 'utf8') })
      await expect(box).toHaveValue(/犬 \| いぬ \| con chó/)
      await page.locator('[data-import-preview]').click()
      await expect(page.locator('[data-import-row]')).toHaveCount(1)
      await expect(page.locator('[data-import-target]').getByLabel('Tên sổ tay')).toHaveValue('Từ file')

      // nháp còn sau khi tải lại
      await page.reload()
      await expect(box).toHaveValue(/犬 \| いぬ \| con chó/)
    })
  })
}
