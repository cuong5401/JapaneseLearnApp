import { expect, test, type Page } from '@playwright/test'

/**
 * Ẩn cách đọc ở mặt trước thẻ + tự tìm câu ví dụ (hàng đợi nền), dịch sang tiếng Việt, lưu vào kho wordExamples.
 * Tatoeba và MyMemory mock bằng page.route; AI mock (provider 'mock', chỉ có ở bản dev).
 *  - 水 (n5-e3d391e7): Tatoeba có bản tiếng Việt;
 *  - 遺伝 (n2-f05d7729): Tatoeba chỉ có tiếng Anh → dịch bằng MyMemory (không key) hoặc AI (có key);
 *  - từ khác: câu "<từ>が好きです。" kèm bản tiếng Việt.
 */
const MIZU = 'n5-e3d391e7'
const IDEN = 'n2-f05d7729'
const KANA = 'n5-bdc6267b' // ベトナム

const sentence = (id: number, text: string, tr: { vie?: string; eng?: string }) => ({
  id,
  text,
  lang: 'jpn',
  license: 'CC BY 2.0 FR',
  owner: 'tester',
  is_unapproved: false,
  translations: [
    ...(tr.vie ? [{ id: id * 10, text: tr.vie, lang: 'vie' }] : []),
    ...(tr.eng ? [{ id: id * 10 + 1, text: tr.eng, lang: 'eng' }] : []),
  ],
})

function sentencesFor(word: string) {
  if (word === '水') return [sentence(101, '水を一杯ください。', { vie: 'Cho tôi một cốc nước.', eng: 'A glass of water, please.' })]
  if (word === '遺伝') return [sentence(201, 'この病気は遺伝しません。', { eng: 'This disease is not hereditary.' })]
  let h = 0
  for (const c of word) h = (h * 31 + c.codePointAt(0)!) % 100000
  return [sentence(1000 + h, `${word}が好きです。`, { vie: `Tôi thích ${word}.` })]
}

interface Calls {
  tatoeba: string[]
  mymemory: string[]
}

async function mockNetwork(page: Page): Promise<Calls> {
  const calls: Calls = { tatoeba: [], mymemory: [] }
  await page.route('https://api.tatoeba.org/**', (route) => {
    const url = new URL(route.request().url())
    calls.tatoeba.push(url.toString())
    const word = (url.searchParams.get('q') ?? '').match(/[぀-ヿ一-鿿々ー]+/)?.[0] ?? ''
    const data = sentencesFor(word)
    return route.fulfill({ json: { data, paging: { total: data.length, has_next: false, next: null } } })
  })
  await page.route('https://api.mymemory.translated.net/**', (route) => {
    calls.mymemory.push(route.request().url())
    return route.fulfill({ json: { responseStatus: 200, responseData: { translatedText: 'Bệnh này không di truyền (MyMemory).' } } })
  })
  return calls
}

/** Sổ "Từ khó" có sẵn các từ (không qua giao diện). */
const seedNotebook = (page: Page, refs: string[], opts: { ai?: boolean } = {}) =>
  page.addInitScript(
    ([refs, ai]) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('jla:v1:migrations', JSON.stringify(['radical-kangxi', 'fsrs']))
      localStorage.setItem(
        'jla:v1:notebooks',
        JSON.stringify({
          books: [{ id: 'default', name: 'Từ khó', color: 'beni', createdAt: 1, updatedAt: 1 }],
          items: { default: (refs as string[]).map((ref, i) => ({ ref, addedAt: 1000 + i })) },
        }),
      )
      if (ai) localStorage.setItem('jla:v1:ai-settings', JSON.stringify({ provider: 'mock' }))
    },
    [refs, Boolean(opts.ai)] as const,
  )

const row = (page: Page, id: string) => page.locator(`[data-notebook-item="${id}"]`)
const flipCard = (page: Page) => page.locator('[data-flashcard-top] [data-flip-card]')

for (const width of [390, 1280]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width < 768 ? 844 : 900 } })

    test('mặt trước thẻ không lộ cách đọc / Hán Việt; mặt sau có câu ví dụ tiếng Việt', async ({ page }) => {
      await mockNetwork(page)
      await seedNotebook(page, [MIZU])
      await page.goto('/notebooks/default')
      await expect(row(page, MIZU).locator('[data-word-example]')).toContainText('Cho tôi một cốc nước.')

      await page.goto('/notebooks/default?bai=1&mode=flashcards')
      const top = page.locator('[data-flashcard-top]')
      const front = top.locator('[data-card-front]')
      await expect(front).toContainText('水')
      await expect(front).not.toContainText('みず')
      await expect(front).not.toContainText('Thủy')
      await expect(front.locator('rt')).toHaveCount(0)
      // mặt sau chưa lật: không đọc được bằng trình đọc màn hình, không tab tới được
      const back = top.locator('[data-card-back]')
      await expect(back).toHaveAttribute('aria-hidden', 'true')
      await expect(back).toHaveAttribute('inert', '')
      expect(await flipCard(page).getAttribute('aria-label')).not.toContain('みず')

      await flipCard(page).click()
      await expect(back).not.toHaveAttribute('aria-hidden', 'true')
      await expect(back).toContainText('みず')
      const ex = back.locator('[data-card-example]')
      await expect(ex).toContainText('水を一杯ください。')
      await expect(ex).toContainText('Cho tôi một cốc nước.')
      await expect(ex.locator('[data-example-tatoeba]')).toHaveAttribute('href', /tatoeba\.org.*101/)
      await expect(ex.locator('[data-example-machine]')).toHaveCount(0)
    })

    test('trang Ôn tập: mặt trước không có cách đọc, mặt sau có câu ví dụ', async ({ page }) => {
      await mockNetwork(page)
      await page.addInitScript((id) => {
        localStorage.setItem('jla:v1:migrations', JSON.stringify(['radical-kangxi', 'fsrs']))
        localStorage.setItem(
          'jla:v1:cards',
          JSON.stringify({ [id]: { id, due: 0, stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0, reps: 0, lapses: 0, state: 0, last_review: 0, learning_steps: 0 } }),
        )
      }, MIZU)
      await page.goto('/review')
      const top = page.locator('[data-flashcard-top]')
      await expect(top.locator('[data-card-front]')).toContainText('水')
      await expect(top.locator('[data-card-front]')).not.toContainText('みず')
      await expect(top.locator('[data-card-front]')).not.toContainText('Thủy')
      await top.locator('[data-flip-card]').click()
      await expect(top.locator('[data-card-back]')).toContainText('みず')
      await expect(top.locator('[data-card-example]')).toContainText('Cho tôi một cốc nước.')
    })

    test('từ chỉ có kana: mặt trước vẫn hiện chữ kana', async ({ page }) => {
      await mockNetwork(page)
      await seedNotebook(page, [KANA])
      await page.goto('/notebooks/default?bai=1&mode=flashcards')
      await expect(page.locator('[data-flashcard-top] [data-card-front]')).toContainText('ベトナム')
    })
  })
}

test.describe('1280px', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  test('thêm từ từ tìm kiếm vào sổ → có ví dụ tiếng Việt; reload không gọi mạng lại', async ({ page }) => {
    const calls = await mockNetwork(page)
    await page.addInitScript(() => localStorage.setItem('jla:v1:migrations', JSON.stringify(['radical-kangxi', 'fsrs'])))
    await page.goto('/notebooks')
    await expect(page.locator('main h1').first()).toBeVisible()
    await page.getByRole('button', { name: /^Tìm từ, chữ Hán/ }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Tìm kiếm' })
    await dialog.getByRole('combobox').or(dialog.getByRole('textbox')).first().fill('水')
    await dialog.locator(`#sr-${MIZU}`).click()
    const bookmark = page.locator(`[data-bookmark="${MIZU}"]`).first()
    await bookmark.click()
    const sheet = page.getByRole('dialog', { name: 'Lưu vào sổ tay' })
    await sheet.getByRole('checkbox').first().check()
    await sheet.getByRole('button', { name: 'Xong' }).click()

    // hàng đợi tự lưu câu vào kho (đồng bộ / xuất tiến độ)
    await expect
      .poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem('jla:v1:word-examples') ?? '{}')[id]?.tr, MIZU))
      .toBe('Cho tôi một cốc nước.')

    await page.goto('/notebooks/default')
    await expect(row(page, MIZU).locator('[data-word-example]')).toContainText('Cho tôi một cốc nước.')

    const before = calls.tatoeba.length
    await page.reload()
    await expect(row(page, MIZU).locator('[data-word-example]')).toContainText('Cho tôi một cốc nước.')
    await page.goto('/notebooks/default?bai=1&mode=flashcards')
    await flipCard(page).click()
    await expect(page.locator('[data-flashcard-top] [data-card-example]')).toContainText('Cho tôi một cốc nước.')
    await page.waitForTimeout(500)
    expect(calls.tatoeba.length).toBe(before)
    expect(calls.mymemory).toHaveLength(0)
  })

  test('câu chỉ có tiếng Anh, chưa có key: dịch bằng MyMemory (chỉ gửi câu), nhãn "dịch máy"', async ({ page }) => {
    const calls = await mockNetwork(page)
    await seedNotebook(page, [IDEN])
    await page.goto('/notebooks/default')
    const ex = row(page, IDEN).locator('[data-word-example]')
    await expect(ex).toContainText('Bệnh này không di truyền (MyMemory).')
    await expect(ex.locator('[data-example-machine]')).toHaveText('dịch máy')
    expect(calls.mymemory).toHaveLength(1)
    const q = new URL(calls.mymemory[0])
    expect([...q.searchParams.keys()].sort()).toEqual(['langpair', 'q'])
    expect(q.searchParams.get('q')).toBe('この病気は遺伝しません。')
    expect(q.searchParams.get('langpair')).toBe('ja|vi')
    const quota = await page.evaluate(() => JSON.parse(localStorage.getItem('jla:mymemory-quota') ?? 'null'))
    expect(quota.chars).toBe('この病気は遺伝しません。'.length)
  })

  test('câu chỉ có tiếng Anh, có key AI: dịch bằng AI, không gọi MyMemory', async ({ page }) => {
    const calls = await mockNetwork(page)
    await seedNotebook(page, [IDEN], { ai: true })
    await page.goto('/notebooks/default')
    const ex = row(page, IDEN).locator('[data-word-example]')
    await expect(ex).toContainText('Bản dịch AI 1.')
    await expect(ex.locator('[data-example-machine]')).toBeVisible()
    expect(calls.mymemory).toHaveLength(0)
  })

  test('chi tiết từ: "Lưu làm ví dụ của thẻ" thay câu của thẻ', async ({ page }) => {
    await mockNetwork(page)
    await seedNotebook(page, [MIZU])
    await page.goto('/notebooks/default')
    await expect(row(page, MIZU).locator('[data-word-example]')).toContainText('水を一杯ください。')

    await page.goto(`/word/${MIZU}`)
    const block = page.locator('[data-examples]').first()
    await expect(block).toHaveAttribute('data-examples-status', 'ready')
    await expect(block.locator('[data-card-example-badge]')).toHaveText('Ví dụ của thẻ')
    await page.evaluate(
      (id) =>
        localStorage.setItem(
          'jla:v1:word-examples',
          JSON.stringify({ [id]: { ja: '水が飲みたい。', tr: 'Tôi muốn uống nước.', trLang: 'vi', trBy: 'source', src: 'tatoeba', tid: 9, at: 1 } }),
        ),
      MIZU,
    )
    await page.reload()
    await expect(block).toHaveAttribute('data-examples-status', 'ready')
    await expect(block.locator('[data-card-example-badge]')).toHaveCount(0)
    await block.getByRole('button', { name: 'Lưu làm ví dụ của thẻ' }).first().click()
    await expect(page.locator('[data-toast]')).toBeVisible()
    await expect(block.locator('[data-card-example-badge]')).toHaveCount(1)
    const saved = await page.evaluate((id) => JSON.parse(localStorage.getItem('jla:v1:word-examples') ?? '{}')[id], MIZU)
    expect(saved).toMatchObject({ ja: '水を一杯ください。', src: 'user' })
  })

  test('sổ tay tạo bằng AI: các từ đều có câu ví dụ', async ({ page }) => {
    await mockNetwork(page)
    await page.addInitScript(() => {
      localStorage.setItem('jla:v1:ai-settings', JSON.stringify({ provider: 'mock' }))
      localStorage.setItem('jla:v1:migrations', JSON.stringify(['radical-kangxi', 'fsrs']))
    })
    await page.goto('/notebooks/ai-topic')
    await page.getByRole('button', { name: 'Nhà hàng, gọi món' }).click()
    await page.getByRole('button', { name: 'Tìm từ', exact: true }).click()
    await expect(page.locator('[data-topic-row]')).toHaveCount(8)
    await expect(page.getByRole('button', { name: 'Tìm từ', exact: true })).toBeEnabled()
    await page.locator('[data-topic-save]').getByRole('button', { name: 'Lưu 8 từ' }).click()
    await expect(page.locator('[data-toast]')).toContainText('Đã thêm 8 từ vào sổ')

    const items = page.locator('[data-notebook-item]')
    await expect(items).toHaveCount(8)
    for (const item of await items.all()) {
      await expect(item.locator('[data-word-example], [data-saved-examples]')).toHaveCount(1)
    }
  })

  test('mất mạng: vẫn học flashcard bình thường, không gọi mạng, không lỗi console', async ({ page, context }) => {
    const calls = await mockNetwork(page)
    const errors: string[] = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(e.message))
    await seedNotebook(page, [MIZU, IDEN])
    await page.goto('/notebooks/default')
    await expect(row(page, MIZU).locator('[data-word-example]')).toContainText('Cho tôi một cốc nước.')
    await expect(row(page, IDEN).locator('[data-word-example]')).toContainText('(MyMemory)')
    // mở flashcard khi còn mạng (dev server không có service worker), rồi mất mạng
    await page.goto('/notebooks/default?bai=1&mode=flashcards')
    await expect(page.locator('[data-flashcard-top] [data-card-front]')).toBeVisible()
    const before = { t: calls.tatoeba.length, m: calls.mymemory.length }

    await context.setOffline(true)
    for (let i = 0; i < 2; i++) {
      await flipCard(page).click()
      await expect(page.locator('[data-flashcard-top] [data-card-example]')).toBeVisible()
      await page.getByRole('button', { name: 'Đã nhớ', exact: true }).click()
    }
    await context.setOffline(false)
    expect(calls.tatoeba.length).toBe(before.t)
    expect(calls.mymemory.length).toBe(before.m)
    expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([])
  })
})
