import { useNotebooks, type NotebookColor } from '../../lib/notebooks'
import { Segmented } from '../Segmented'
import { BookColor } from './BookColor'
import { ColorPicker } from './SaveSheet'
import { t } from '../../i18n'

/** Sổ đích khi lưu nhiều từ một lần: sổ mới (tên, màu) hoặc sổ có sẵn. */
export type Target = { kind: 'new'; name: string; color: NotebookColor } | { kind: 'book'; id: string }

/**
 * Chọn sổ đích (dùng chung: Tạo sổ theo chủ đề bằng AI, Nhập từ vựng).
 * `fixedBookId`: chỉ hiện tên sổ đó (vào từ trong một sổ). `defaultName`: tên gợi ý khi chuyển sang "Sổ mới".
 */
export function TargetPicker({
  value,
  onChange,
  defaultName,
  fixedBookId,
  heading,
}: {
  value: Target
  onChange: (t: Target) => void
  defaultName: string
  fixedBookId?: string
  heading: string
}) {
  const nb = useNotebooks()
  const fixed = fixedBookId ? nb.books.find((b) => b.id === fixedBookId) : undefined
  const input = 'mt-1 h-11 w-full rounded-lg border-2 border-line bg-paper px-3 outline-none focus:border-ai pointer-coarse:text-base'
  if (fixed) {
    return (
      <>
        <h2 className="font-semibold">{heading}</h2>
        <p className="mt-2 flex items-center gap-2">
          <BookColor color={fixed.color} className="size-5" />
          <span className="font-medium">{fixed.name}</span>
        </p>
      </>
    )
  }
  return (
    <>
      <h2 className="font-semibold">{heading}</h2>
      <div className="mt-2">
        <Segmented
          size="sm"
          label={heading}
          value={value.kind}
          onChange={(k) => onChange(k === 'new' ? { kind: 'new', name: defaultName, color: 'ai' } : { kind: 'book', id: nb.books[0].id })}
          options={[
            { value: 'new', label: t('topicNotebook.soMoi') },
            { value: 'book', label: t('topicNotebook.soCoSan') },
          ]}
        />
      </div>
      {value.kind === 'new' ? (
        <div className="mt-3">
          <label className="block text-sm font-medium">
            {t('notebooks.tenSoTay')}
            <input value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} maxLength={60} placeholder={defaultName} className={input} />
          </label>
          <p className="mt-3 mb-1.5 text-sm font-medium">{t('notebooks.mau')}</p>
          <ColorPicker value={value.color} onChange={(color) => onChange({ ...value, color })} />
        </div>
      ) : (
        <label className="mt-3 block text-sm font-medium">
          {t('topicNotebook.chonSo')}
          <select value={value.id} onChange={(e) => onChange({ kind: 'book', id: e.target.value })} className={input}>
            {nb.books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}
