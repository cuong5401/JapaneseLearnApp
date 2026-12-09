// Phải đứng đầu: migrate localStorage trước khi module store nào được nạp.
import './lib/migrateOnLoad'
import { StrictMode } from 'react'
import { MotionConfig } from 'motion/react'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createBrowserRouter, redirect } from 'react-router-dom'
import './index.css'
import { RouteError } from './components/ErrorPanel'
import { Layout } from './components/Layout'
import { LegacyLevel } from './components/LegacyLevel'
import { UnlockGate } from './components/UnlockGate'
import { fixDuplicateBase } from './lib/basePath'
import { initLocale, useLocale } from './i18n'
import { loadManifest } from './lib/dataStore'
import { PUBLIC_BUILD } from './lib/edition'
import { SYNC_CONFIGURED } from './lib/sync/config'
import { syncEnabledHere } from './lib/sync/state'
// Bắt sự kiện beforeinstallprompt sớm, trước khi trang nào kịp render.
import './lib/install'

// Link / bookmark hỏng do lỗi cũ (basename bị lặp: /JapaneseLearnApp/JapaneseLearnApp/…): sửa URL trước khi router đọc.
const fixedPath = fixDuplicateBase(window.location.pathname, import.meta.env.BASE_URL)
if (fixedPath) window.history.replaceState(window.history.state, '', fixedPath + window.location.search + window.location.hash)

// Mỗi trang tách thành chunk riêng, tải khi điều hướng tới.
const router = createBrowserRouter([
  {
    element: <Layout />,
    // Trang đầu tiên tải trong chớp mắt; nền giấy trống thay vì cảnh báo.
    hydrateFallbackElement: <div className="min-h-dvh bg-paper" />,
    children: [
      // Lỗi tải trang (chunk lỗi sau khi cập nhật, mất mạng) hoặc lỗi render: báo trong vùng main, sidebar vẫn còn.
      {
        errorElement: <RouteError />,
        children: [
      { path: '/', lazy: () => import('./pages/Home').then((m) => ({ Component: m.Home })) },
      { path: '/learn', lazy: () => import('./pages/Learn').then((m) => ({ Component: m.Learn })) },
      { path: '/learn/counters', lazy: () => import('./pages/Counters').then((m) => ({ Component: m.Counters })) },
      { path: '/me', lazy: () => import('./pages/Me').then((m) => ({ Component: m.Me })) },
      { path: '/kana', lazy: () => import('./pages/Kana').then((m) => ({ Component: m.Kana })) },
      { path: '/vocab/:deck', lazy: () => import('./pages/VocabDeck').then((m) => ({ Component: m.VocabDeck })) },
      { path: '/vocab/:deck/:lesson', lazy: () => import('./pages/Lesson').then((m) => ({ Component: m.Lesson })) },
      { path: '/word/:id', lazy: () => import('./pages/WordPage').then((m) => ({ Component: m.WordPage })) },
      { path: '/kanji', lazy: () => import('./pages/Kanji').then((m) => ({ Component: m.Kanji })) },
      { path: '/kanji/:kid/learn', lazy: () => import('./pages/KanjiLearn').then((m) => ({ Component: m.KanjiLearn })) },
      {
        path: '/grammar',
        // Chuyển tới cấp có dữ liệu thấp nhất ngay ở loader (trước khi render). Trước đây dùng <Navigate> trong trang:
        // bấm sang trang khác lúc trang Ngữ pháp đang thoát (hiệu ứng chuyển trang) thì lệnh chuyển chạy muộn kéo URL về lại.
        loader: async () => {
          if (PUBLIC_BUILD) return null
          const first = await loadManifest()
            .then((m) => m.files.find((f) => f.kind === 'grammar' && f.count > 0)?.level)
            .catch(() => undefined)
          return redirect(`/grammar/${(first ?? 'N4').toLowerCase()}`)
        },
        lazy: () => import('./pages/Grammar').then((m) => ({ Component: m.Grammar })),
      },
      { path: '/grammar/:level', lazy: () => import('./pages/Grammar').then((m) => ({ Component: m.Grammar })) },
      { path: '/grammar/:level/:gid', lazy: () => import('./pages/GrammarDetail').then((m) => ({ Component: m.GrammarDetail })) },
      { path: '/terms/:category', lazy: () => import('./pages/DeckHub').then((m) => ({ Component: m.DeckHub })) },
      {
        path: '/terms/:category/flashcards',
        lazy: () => import('./pages/DeckHub').then((m) => ({ Component: () => <m.TermStudy mode="flashcards" /> })),
      },
      {
        path: '/terms/:category/quiz',
        lazy: () => import('./pages/DeckHub').then((m) => ({ Component: () => <m.TermStudy mode="quiz" /> })),
      },
      { path: '/review', lazy: () => import('./pages/Review').then((m) => ({ Component: m.Review })) },
      { path: '/notebooks', lazy: () => import('./pages/Notebooks').then((m) => ({ Component: m.Notebooks })) },
      { path: '/notebooks/ai-topic', lazy: () => import('./pages/TopicNotebook').then((m) => ({ Component: m.TopicNotebook })) },
      { path: '/notebooks/import', lazy: () => import('./pages/VocabImport').then((m) => ({ Component: m.VocabImport })) },
      { path: '/notebooks/:id', lazy: () => import('./pages/NotebookPage').then((m) => ({ Component: m.NotebookPage })) },
      { path: '/writing', lazy: () => import('./pages/Writing').then((m) => ({ Component: m.Writing })) },
      { path: '/progress', lazy: () => import('./pages/Progress').then((m) => ({ Component: m.Progress })) },
      { path: '/ai', lazy: () => import('./pages/AskAi').then((m) => ({ Component: m.AskAi })) },
      { path: '/settings', lazy: () => import('./pages/Settings').then((m) => ({ Component: m.Settings })) },
      { path: '/level/:level/kanji', element: <LegacyLevel kanji /> },
      { path: '/level/:level/*', element: <LegacyLevel /> },
      { path: '/level/:level', element: <LegacyLevel /> },
      { path: '*', lazy: () => import('./pages/NotFound').then((m) => ({ Component: m.NotFound })) },
        ],
      },
    ],
  },
], { basename: import.meta.env.BASE_URL })

/**
 * Đổi ngôn ngữ giao diện: render lại cả cây với từ điển mới (key = ngôn ngữ). Router tạo một lần ở trên nên URL,
 * lịch sử và dữ liệu đã tải giữ nguyên; không tải lại trang.
 */
function LocaleRoot() {
  const locale = useLocale()
  return (
    <UnlockGate key={locale}>
      <RouterProvider router={router} />
    </UnlockGate>
  )
}

// Nạp từ điển của ngôn ngữ đã chọn trước khi render (chunk nhỏ, đã precache).
void initLocale().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <LocaleRoot />
      </MotionConfig>
    </StrictMode>,
  )
  // Đồng bộ chỉ nạp (và chỉ gọi Supabase) khi máy này đã bật đồng bộ.
  if (SYNC_CONFIGURED && syncEnabledHere()) void import('./lib/sync/engine').then((m) => m.syncEngine().start())
  // Hàng đợi tìm câu ví dụ: bắt sự kiện "thêm từ vào sổ tay", làm tiếp phần dở lần trước, dịch lại câu tiếng Anh.
  void import('./lib/exampleQueueLive').then((m) => m.startExampleQueue())
})
