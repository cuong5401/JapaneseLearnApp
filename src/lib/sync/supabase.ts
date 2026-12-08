/**
 * Điểm nạp thư viện Supabase: chỉ được import động (api.ts) → chunk riêng `assets/supabase-*.js`,
 * không precache (vite.config.ts globIgnores), chỉ tải khi máy bật đồng bộ.
 */
export { createClient } from '@supabase/supabase-js'
