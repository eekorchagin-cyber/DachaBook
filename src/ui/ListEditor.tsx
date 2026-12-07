import { useState } from 'react'
import { cleanItem, itemProblem } from '../domain/dictionaries'

interface ListEditorProps {
  label: string
  items: string[]
  defaults: string[]
  placeholder: string
  onSave: (items: string[]) => Promise<void>
  onRename: (from: string, to: string) => Promise<boolean>
  onRemove: (item: string) => Promise<boolean>
  /** Ссылка у пункта, например на связки вида работ. */
  hrefFor?: (item: string) => string
  hrefLabel?: string
  /** Отметка у каждого пункта отдельной строкой, например «уход за растениями» у вида работ. */
  mark?: { label: string; isMarked: (item: string) => boolean; onMark: (item: string, marked: boolean) => Promise<void> }
}

function ItemRow(props: { item: string; items: string[]; index: number } & Pick<ListEditorProps, 'onRename' | 'onRemove' | 'hrefFor' | 'hrefLabel' | 'mark'>) {
  const { item, items, index } = props
  const [value, setValue] = useState(item)
  const [error, setError] = useState<string | null>(null)

  const commit = async () => {
    const next = cleanItem(value)
    if (next === item) return setValue(item)
    const problem = itemProblem(items, next, item)
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    if (!(await props.onRename(item, next))) setValue(item)
  }

  const name = (
    <>
      <input
        aria-label={`Пункт ${index + 1}`}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            setValue(item)
            setError(null)
          }
        }}
      />
      {props.hrefFor && (
        <a className="source-link" href={props.hrefFor(item)} aria-label={`${props.hrefLabel ?? 'Открыть'} «${item}»`}>
          {props.hrefLabel ?? 'Открыть'}
        </a>
      )}
      <button type="button" className="icon-button" aria-label={`Убрать «${item}»`} onClick={() => void props.onRemove(item)}>
        ×
      </button>
    </>
  )

  return (
    <li className={props.mark ? 'dictionary-row with-mark' : 'dictionary-row'}>
      {props.mark ? <div className="dictionary-name">{name}</div> : name}
      {props.mark && (
        <label className="dictionary-mark">
          <input
            type="checkbox"
            aria-label={`${props.mark.label}: «${item}»`}
            checked={props.mark.isMarked(item)}
            onChange={(event) => void props.mark?.onMark(item, event.target.checked)}
          />
          {props.mark.label}
        </label>
      )}
      {error && <span className="error">{error}</span>}
    </li>
  )
}

/** Редактор справочника: правка названия на месте (Enter — сохранить, Esc — отменить), порядок, удаление, добавление. */
export function ListEditor(props: ListEditorProps) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const missing = props.defaults.filter((item) => !itemProblem(props.items, item))

  const add = async () => {
    const problem = itemProblem(props.items, draft)
    if (problem) {
      setError(problem)
      return
    }
    await props.onSave([...props.items, cleanItem(draft)])
    setDraft('')
    setError(null)
  }

  return (
    <div className="dictionary">
      <ul className="dictionary-list" aria-label={props.label}>
        {props.items.map((item, index) => (
          <ItemRow key={item} item={item} items={props.items} index={index} onRename={props.onRename} onRemove={props.onRemove} hrefFor={props.hrefFor} hrefLabel={props.hrefLabel} mark={props.mark} />
        ))}
      </ul>
      <div className="dictionary-row">
        <input
          aria-label={`Новый пункт: ${props.label}`}
          placeholder={props.placeholder}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void add()
          }}
        />
        <button type="button" className="button secondary small" disabled={!draft.trim()} onClick={() => void add()}>
          Добавить
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {missing.length > 0 && (
        <button type="button" className="button secondary small" onClick={() => void props.onSave([...props.items, ...missing])}>
          Вернуть стандартные ({missing.length})
        </button>
      )}
    </div>
  )
}
