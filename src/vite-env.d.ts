/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/** true khi build bản web công khai (GitHub Pages): không có ngữ pháp lấy từ sách. */
declare const __PUBLIC_BUILD__: boolean

/** SHA-256 của "kotonoha-unlock:" + mã 4 số; rỗng = không cần mở khóa. */
declare const __UNLOCK_HASH__: string

interface ImportMetaEnv {
  /** Đồng bộ (Supabase). Không có → ẩn tính năng đồng bộ. */
  readonly VITE_SUPABASE_URL?: string
  /** Publishable key (sb_publishable_…), công khai được: quyền chỉ qua các hàm RPC của supabase/migrations/001_sync.sql */
  readonly VITE_SUPABASE_ANON_KEY?: string
}
