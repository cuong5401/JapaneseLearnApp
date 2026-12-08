# Kotonoha: học tiếng Nhật

Web app học tiếng Nhật cho người Việt: kana, từ vựng và chữ Hán từ N5 đến N1, thuật ngữ chuyên ngành (IT, điện tử, văn phòng), quiz và ôn tập ngắt quãng.

**Bản web:** https://cuong5401.github.io/JapaneseLearnApp/ (cài được như app trên điện thoại).

## Web dùng cá nhân

Bản trên GitHub Pages là bản đầy đủ (có ngữ pháp N4–N1), dùng cho cá nhân:
- **Không cho công cụ tìm kiếm lập chỉ mục:** thẻ `<meta name="robots" content="noindex, nofollow">` trong `index.html` và `public/robots.txt`.
- **Mã mở khóa 4 số:** lần đầu mở trên một máy phải nhập mã; đúng thì lưu trong localStorage, không hỏi lại. Mã lấy từ secret `VITE_UNLOCK_CODE` lúc build; bundle chỉ chứa mã băm SHA-256, không chứa con số. Không đặt secret thì không có màn nhập mã. Đây là rào chắn người lạ, không phải bảo mật thật: file trong `data/` vẫn tải trực tiếp được, và mã 4 số có thể thử dần.

`npm run build:public` (hoặc `VITE_PUBLIC_BUILD=true`) vẫn có để build bản không kèm ngữ pháp N4–N1 khi cần, nhưng workflow deploy không dùng.

## Chạy dự án

```bash
npm install
npm run dev           # bản đầy đủ: http://localhost:5173
npm run build         # build bản đầy đủ vào dist/ (base /JapaneseLearnApp/)
npm run build:public  # bản không kèm ngữ pháp N4–N1 (không dùng khi deploy)
npm run preview       # xem bản đã build: http://localhost:4173/JapaneseLearnApp/
# Thử màn nhập mã ở máy: VITE_UNLOCK_CODE=1234 npm run build && npm run preview
npm run lint
npm run test:e2e # Playwright: chữ không tràn ô GridCell, không cuộn ngang ở 390–1440px
```

## Deploy

- Mỗi lần push lên `main`, workflow [.github/workflows/deploy.yml](.github/workflows/deploy.yml) chạy `npm ci → lint → test → build` (bản đầy đủ, mã mở khóa từ secret `VITE_UNLOCK_CODE`), kiểm tra dist có đủ ngữ pháp, `robots.txt`, `404.html`, rồi đưa lên GitHub Pages. Lint hoặc test lỗi thì không deploy.
- Cài đặt một lần trên GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
- Mã mở khóa: **Settings → Secrets and variables → Actions → New repository secret**, tên `VITE_UNLOCK_CODE`, giá trị 4 chữ số; sau đó chạy lại workflow.
- Chạy lại thủ công: tab **Actions → Deploy GitHub Pages → Run workflow**.
- Build dùng `base = /JapaneseLearnApp/`; router và mọi đường dẫn dữ liệu đi theo `import.meta.env.BASE_URL`. `dist/404.html` là bản sao của `index.html`, nên F5 ở trang con không bị 404.

## App trên điện thoại (PWA)

- Android/Chrome/Edge: nút **Cài app** ở cuối sidebar (máy tính) hoặc trang **Tiến độ**.
- iPhone/iPad: mở bằng Safari → nút Chia sẻ → **Thêm vào MH chính**.
- Vỏ app được lưu sẵn; dữ liệu bài học được lưu khi mở, nên **học offline được những bài đã mở**.
- Khi có bản mới, app hiện "Có bản cập nhật" kèm nút **Tải lại**.
- Icon trong `public/icons/` sinh từ thiết kế favicon bằng `npm run icons`.

## Chuyển tiến độ giữa các máy

Tiến độ lưu trong localStorage của từng trình duyệt. Ở trang **Tiến độ**:
- **Xuất tiến độ**: tải file `kotonoha-tien-do-YYYY-MM-DD.json`.
- **Nhập tiến độ**: chọn file đó ở máy khác. Hai bên được gộp, mỗi thẻ giữ bản ôn gần nhất.

### Đồng bộ tự động bằng mã (tùy chọn, Supabase)

**Cài đặt → Đồng bộ giữa các thiết bị**: máy đầu tiên bấm **Bật đồng bộ** (tạo mã dạng `K7Q-9XM`, đưa dữ liệu lên), máy khác
bấm **Nhập mã đồng bộ**. Sau đó chỉ phần thay đổi được gửi / tải, tự động. Dữ liệu được mã hóa (AES-GCM) trên máy trước khi gửi;
mã gốc và khóa không bao giờ rời máy. API key AI, ngôn ngữ, giao diện sáng / tối không đồng bộ.

Cài đặt một lần:
1. Supabase Dashboard → **SQL Editor** → **New query** → dán toàn bộ [supabase/migrations/001_sync.sql](supabase/migrations/001_sync.sql)
   → **Run** (chạy lại nhiều lần không lỗi; mỗi lần sửa file thì chạy lại).
2. Supabase → **Project Settings → API Keys**: lấy Project URL và **publishable key** (`sb_publishable_…`, khóa công khai; không dùng
   secret key).
3. GitHub → **Settings → Secrets and variables → Actions → Variables**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
   (workflow đọc bằng `vars.*`). Máy dev: chép `.env.example` thành `.env.local` (không commit) và điền 2 biến.
4. Không có 2 biến thì bản build ẩn hoàn toàn tính năng đồng bộ.

## Công nghệ

- Vite + React + TypeScript
- Tailwind CSS v4 (plugin `@tailwindcss/vite`, dark mode theo class `.dark`)
- React Router
- [wanakana](https://github.com/WaniKani/WanaKana) để chuyển romaji ↔ kana khi chấm đáp án
- Web Speech API (`ja-JP`) để đọc phát âm
- Tiến độ lưu trong `localStorage`; đồng bộ tùy chọn giữa các máy qua Supabase (RPC, mã hóa đầu-cuối)
- vite-plugin-pwa (Workbox) cho service worker và manifest

## Chức năng

| Trang | Đường dẫn |
|---|---|
| Điều hướng 5 mục: Trang chủ · Học · Ôn tập · Sổ tay · Cá nhân (Hỏi AI là tab nổi ở lề phải) | sidebar / thanh đáy |
| Trang chủ gọn (desktop vừa 1 màn hình): Ôn tập hôm nay, Học tiếp, chữ Hán ngẫu nhiên, lối tắt N5…N1, Chữ Hán, Ngữ pháp, Kana, Cách đếm | `/` |
| Học: mọi bộ học theo nhóm (Từ vựng JLPT, bộ từ khác, chữ Hán, ngữ pháp, kana, cách đếm, thuật ngữ, luyện viết) kèm tiến độ | `/learn` |
| Cách đếm (助数詞): quy tắc biến âm, 49 trợ số từ có bảng 1–10 + 何 (ô bất quy tắc tô đỏ, có lý do, nghe từng ô), 58 trợ số từ khác; flashcard "3 + 本", quiz chọn cách đọc / chọn trợ số từ cho câu / gõ cách đọc; ô hay sai và ô bất quy tắc vào lịch ôn | `/learn/counters` |
| Cá nhân: tiến độ, cài đặt, Hỏi AI, giao diện, cài app, giới thiệu / nguồn dữ liệu | `/me` |
| Bộ từ (N5–N1, Từ ghép, Từ láy, Phó từ): lưới bài, "Học tiếp", Từ chưa thuộc, đổi 20/30/50 từ mỗi bài | `/vocab/n5` |
| Bài học: Danh sách, Flashcard (vuốt để chấm), Quiz | `/vocab/n5/1`, `/vocab/n5/weak` |
| Chi tiết từ: Hán Việt, cách viết khác, từ gốc, ghi chú, từ liên quan (N1), chữ Hán trong từ | `/word/:id` |
| Ngăn xếp chi tiết: bấm từ / chữ Hán / bộ thủ ở bất kỳ đâu (chi tiết chữ Hán, kết quả tìm kiếm, từ liên quan, sổ tay) mở trong panel hoặc bottom sheet, có "← 日" để quay lại; lưu trong URL nên F5 và nút Back hoạt động đúng | `?k=日&xem=w:…~k:…` |
| Chữ Hán chia bài 20/30/50 (lọc theo cấp xuất hiện), mỗi bài: Danh sách, Flashcard (âm Hán Việt + từ tiêu biểu), Quiz âm Hán Việt; thẻ SRS kanji | `/kanji?level=N5&bai=2&mode=flashcards` |
| Bộ thủ chia bài theo số bộ: Danh sách, Flashcard (tên, nghĩa, chữ thuộc bộ), Quiz chọn tên; thẻ SRS `rd-001…` | `/kanji?tab=radicals&bai=1` |
| Sổ tay: nút đánh dấu trên thẻ, dòng từ, chi tiết từ/chữ/bộ, ngữ pháp; lưu vào nhiều sổ, nhấn giữ để lưu nhanh; mỗi sổ chia bài, Flashcard, Quiz, thêm cả sổ vào lịch ôn | `/notebooks`, `/notebooks/:id` |
| Ngữ pháp N5–N1 (N4 nhóm theo bài 26–50; N3, N5 lọc theo nhóm chủ đề `?nhom=`), chi tiết mẫu, "Đã hiểu" đưa vào lịch ôn; mẫu Kotonoha tự soạn có nhãn "chưa kiểm tra" đến khi bấm "Đã kiểm tra" | `/grammar/n3`, `/grammar/n3/:id` |
| Tìm kiếm (phím `/`): chữ Nhật, kana, romaji, Hán Việt, nghĩa tiếng Việt không dấu | hộp tìm kiếm |
| Hỏi AI: tra từ, giải thích ngữ pháp, luyện hội thoại, sửa câu (Gemini hoặc Claude, key của bạn); Cài đặt AI và trình độ | `/ai`, `/settings` |
| Vẽ tay để tìm chữ Hán (nút bút vẽ ở hộp tìm kiếm, "Vẽ chữ" ở trang Kanji): 10 ứng viên sau mỗi nét, chọn chữ để ghép vào ô tìm (日 rồi 本 → 日本), "Xem chữ" mở chi tiết; chữ ngoài danh sách có trang tối giản và lưu được vào sổ tay | hộp tìm kiếm, `/kanji` |
| Ôn tập SRS cho từ vựng, chữ Hán, ngữ pháp | `/review` |
| Thuật ngữ IT, điện tử, văn phòng | `/terms/it` |
| Luyện kana: bảng 50 âm, âm đục, âm ghép (Hiragana/Katakana), chọn hàng để luyện, chữ yếu, ôn ngẫu nhiên; phiên có đầu có cuối (gõ romaji, trắc nghiệm, ngược lại, nghe, trộn), câu sai hỏi lại sau 3–5 câu; mức thuộc từng chữ | `/kana` |
| Tiến độ: từ vựng, kanji, ngữ pháp, kana; xuất/nhập tiến độ | `/progress` |
| Luyện viết: chọn bài Chữ Hán (một hoặc nhiều bài), sổ tay, hàng kana hoặc tự nhập chữ; tích / kéo đổi thứ tự; tùy chọn khổ giấy, số chữ/trang, số ô, chữ mờ để tô, số thứ tự nét, đường kẻ, hàng tiêu đề (Hán Việt, On, Kun), từ ví dụ; xem trước đúng bản in; tải PDF (vector, font nhúng subset), Word (.docx, sửa được tiêu đề), In / chia sẻ (iPhone). Nút "Tạo phiếu luyện viết" ở trang bài Chữ Hán, Sổ tay, bảng kana | `/writing?src=kanji&level=N5&bai=1` |

## Hỏi AI (Gemini | Claude)

Trang `/ai`: chat bằng tiếng Việt ở 4 chế độ (Tra từ, Giải thích ngữ pháp, Luyện hội thoại, Sửa câu tiếng Nhật), câu trả lời hiện dần, có furigana (`<ruby>`) và thẻ từ (nghe, lưu vào sổ tay). Nút "Hỏi AI" ở chi tiết từ, chữ Hán, mẫu ngữ pháp; "Nhờ AI đoán" trong bảng vẽ chữ.

- **Không có server**: trình duyệt gọi thẳng API bằng key của chính bạn. Nhập key ở **Cài đặt → AI** (`/settings`): Gemini (key miễn phí ở [Google AI Studio](https://aistudio.google.com/apikey)) hoặc Claude ([Anthropic Console](https://console.anthropic.com/settings/keys)).
- **Key chỉ nằm trong localStorage của máy đó** (`jla:ai-key:<nhà cung cấp>`): không có trong code, repo, file Xuất tiến độ hay log. Ai dùng được trình duyệt của bạn thì cũng đọc được key, nên đừng nhập trên máy dùng chung. `npm run check:secrets` (CI chạy sau build) quét repo và `dist/` tìm chuỗi giống API key.
- Gemini: `streamGenerateContent?alt=sse` với header `x-goog-api-key`, mặc định `gemini-3.8-flash`. Claude: SDK chính thức `@anthropic-ai/sdk` với `dangerouslyAllowBrowser` (header `anthropic-dangerous-direct-browser-access`), mặc định `claude-haiku-5-5`, effort thấp. Lớp chung ở `src/lib/ai/`; SDK Claude chỉ tải khi chọn Claude, không precache.
- Lịch sử: tối đa 10 cuộc trên máy (cuộc thứ 11 xóa cuộc cũ nhất chưa ghim); mỗi lượt gửi tối đa 20 tin gần nhất. Từ AI gợi ý mà Kotonoha chưa có được lưu riêng (`aw-…`) khi bấm lưu sổ tay, và có trong Xuất / Nhập.
- Test dùng nhà cung cấp giả (`src/lib/ai/mock.ts`, chỉ có ở bản dev), không dùng key thật.

## Dữ liệu

- Dữ liệu học nằm trong `public/data/` (xem [DATA-README.md](DATA-README.md)), sinh từ Excel bằng `scripts/convert_xlsx.py`. **Không sửa tay** các file này; file Excel nguồn (`data-source/*.xlsx`) không đưa lên git.
- Dữ liệu được `fetch` khi cần (`src/lib/dataStore.ts`), cache theo đường dẫn + `hash` trong manifest, không đóng gói vào bundle.
- Ngữ pháp tự soạn: `data-source/grammar-extra/n3.json`, `n5.json` (có trong git, cùng kiểu `GrammarEntry` thêm `group`, `notes`, `related`, `"source": "kotonoha"`, `"auto": true`). Giải thích và câu ví dụ do Kotonoha tự viết, chưa qua người kiểm tra. `scripts/convert_xlsx.py` gộp vào `public/data/grammar/`: mục từ Excel trước, mục tự soạn sau; mẫu đã có trong Excel thì báo lỗi (dùng `related: ["#số chương"]` để trỏ tới). Kiểm tra nhanh không cần Excel: `python scripts/convert_xlsx.py --check`.
- Cách đếm: `data-source/counters.json` (tự soạn, có trong git, không lấy từ Excel). Convert kiểm tra rồi chép sang `public/data/counters.json` và manifest; chỉ cập nhật phần này (không cần Excel): `python scripts/convert_xlsx.py --counters`.
- Sheet N3 trong Excel mất tiêu đề phần lớn chương; `data-source/grammar-extra/n3-chapters.json` ghi điểm cắt, tiêu đề và nhóm chủ đề cho 55 chương. Script dừng nếu một id ngữ pháp cũ biến mất (để không mất tiến độ).
- Hook: `useManifest`, `useVocab`, `useKanjiIndex`, `useRadicals`, `useGrammar`, `useEntries(ids)` (`src/hooks/useData.ts`).
- Tiến độ SRS lưu theo `id` trong localStorage; thẻ có ID không còn tồn tại được bỏ qua.
- Thuật ngữ chuyên ngành nhỏ vẫn đóng gói sẵn trong `src/data/terms/`.
- Chữ Hán thuộc từng bộ thủ: `src/data/radical-kanji.json`, sinh bằng `node scripts/build-radical-kanji.mjs <Unihan_IRGSources.txt>` từ trường `kRSUnicode` của [Unicode Unihan](https://www.unicode.org/charts/unihan.html) (© Unicode, Inc., [Unicode License](https://www.unicode.org/license.txt)). Mỗi chữ thuộc đúng một bộ chính.
- Nhận dạng chữ viết tay: [KanjiCanvas](https://github.com/asdfjkl/kanjicanvas) (Copyright (c) 2019 Dominik Klein, Kanji Canvas, MIT) trong `src/vendor/kanjicanvas/`; mẫu nét đã rút gọn bằng `scripts/compact-ref-patterns.mjs` (xem README trong thư mục). Chạy trong Web Worker, chỉ tải khi mở bảng vẽ. Ứng viên có trong kanji.json được xếp trước (giữ thứ tự của thư viện trong từng nhóm), vì vài mẫu chữ hiếm như 曰 lấn các chữ dạng hộp như 日, 目.
- Sổ tay chỉ lưu id mục (localStorage `jla:v1:notebooks`) và có trong Xuất / Nhập tiến độ.
- **Dữ liệu thứ tự nét: [KanjiVG](https://kanjivg.tagaini.net) (Ulrich Apel), [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).**
  `public/data/strokes/<hex>.json` (chữ Hán trong kanji.json, bộ thủ, hiragana, katakana) sinh bằng
  `py scripts/import-strokes.py` (tải bản release `*-main.zip` mới nhất) hoặc `--zip <file>`; báo cáo ở
  `public/data/import-report-strokes.md`. App đọc `strokes/index.json` trước, chữ không có dữ liệu thì không tải.

- **Âm On / Kun, số nét, cấp JLPT cũ: [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project) (EDRDG), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).**
  `public/data/kanji/kanji-readings.json` sinh bằng `py scripts/import-kanjidic.py` (tải `kanjidic2.xml.gz` mới nhất) hoặc
  `--file <kanjidic2.xml.gz>`; báo cáo ở `public/data/import-report-kanjidic.md`. Hiện trong panel chi tiết chữ Hán và phiếu luyện viết.
- Font nhúng phiếu luyện viết (`src/assets/fonts/`): Noto Sans JP, Be Vietnam Pro, Klee One ([SIL OFL 1.1](https://openfontlicense.org)),
  subset sẵn bằng `node scripts/build-pdf-fonts.mjs` (chạy lại khi danh sách chữ đổi).

## Kiểm tra

```bash
npm test          # Vitest: dataStore, chia bài, tìm kiếm, xuất/nhập tiến độ, phiên luyện kana
npm run test:e2e  # Playwright: bố cục 390–1440px, chữ không tràn ô GridCell, luyện kana, chữ Hán ngẫu nhiên,
                  # điện thoại (iPhone/WebKit, Android): không zoom khi nhập/chạm đúp, không cuộn cao su
npm run build && npm run test:e2e:preview
                  # Playwright trên bản build (vite preview, base /JapaneseLearnApp/ như GitHub Pages):
                  # điều hướng khi khung chat AI mở không lặp basename. CI chạy bước này trước khi deploy.
```

Lần đầu chạy e2e: `npx playwright install chromium webkit`.
