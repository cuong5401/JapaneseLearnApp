import { useEffect } from 'react'

/**
 * Tìm trước câu ví dụ cho các từ (thẻ hiện tại + vài thẻ kế, từ trong sổ đang mở). Hàng đợi tải lười,
 * tự bỏ id không phải từ vựng / đã có ví dụ, tự giới hạn tốc độ, chỉ chạy khi có mạng.
 */
export function usePrefetchExamples(ids: readonly string[]) {
  const key = ids.join(',')
  useEffect(() => {
    if (!key) return
    const run = { alive: true }
    void import('../lib/exampleQueueLive').then((m) => {
      if (run.alive) m.ensureExamples(key.split(','))
    })
    return () => {
      run.alive = false
    }
  }, [key])
}
