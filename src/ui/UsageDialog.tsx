/** Подтверждение фактического расхода: количество можно поправить до списания из запаса. */
export function UsageDialog(props: {
  title: string
  message: string
  rows: { id: string; name: string; quantity: string; unit: string }[]
  confirmLabel?: string
  onQuantity: (id: string, quantity: string) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <div className="dialog-backdrop" role="presentation">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="usage-dialog-title">
        <h2 id="usage-dialog-title">{props.title}</h2>
        <p>{props.message}</p>
        {props.rows.map((row) => (
          <label key={row.id} className="field">
            {row.name}, {row.unit}
            <input
              aria-label={`Расход: ${row.name}`}
              inputMode="decimal"
              value={row.quantity}
              onChange={(event) => props.onQuantity(row.id, event.target.value)}
            />
          </label>
        ))}
        <div className="actions dialog-actions">
          <button type="button" className="button" onClick={props.onConfirm}>
            {props.confirmLabel ?? 'Списать из запаса'}
          </button>
          <button type="button" className="button secondary" onClick={props.onCancel}>
            Отмена
          </button>
        </div>
      </div>
    </div>
  )
}
