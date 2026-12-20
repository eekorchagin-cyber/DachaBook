import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../app/store'
import { SHOPPING_STATUS, shoppingPackText, shoppingQuantityText, shoppingVoimiText } from '../domain/shopping'
import { addToShoppingList, draftsFromPlan } from '../plan/shoppingActions'
import { confirmPurchasePlaced } from '../plan/stockActions'
import type { ShoppingItem } from '../domain/types'
import { db } from '../storage/db'
import { EmptyState, Screen } from '../ui/Screen'
import { ActionButton } from '../ui/Section'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { errorText } from '../lib/format'
import { useState } from 'react'
import { createPortal } from 'react-dom'

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = value
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.left = '-9999px'
      document.body.append(area)
      area.select()
      const ok = document.execCommand('copy')
      area.remove()
      return ok
    } catch {
      return false
    }
  }
}

/**
 * В буфер — только строки товаров (без заголовка).
 * Системное «Поделиться» с title на iPhone при «Скопировать» кладёт в буфер одно «Список покупок».
 */
async function copyVoimiList(text: string): Promise<'copied' | 'manual'> {
  if (await copyText(text)) return 'copied'
  return 'manual'
}

export function ShoppingScreen() {
  const items = useLiveQuery(() => db.shoppingItems.filter((item) => !item.deletedAt).toArray(), [])
  const consumables = useLiveQuery(() => db.consumables.filter((item) => !item.deletedAt).toArray(), [])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [manualText, setManualText] = useState<string | null>(null)
  const [placeAsk, setPlaceAsk] = useState<ShoppingItem | null>(null)
  const list = [...(items ?? [])].sort((a, b) => Number(a.status === 'bought') - Number(b.status === 'bought') || a.name.localeCompare(b.name, 'ru'))
  const open = list.filter((item) => item.status === 'toBuy')
  const bought = list.filter((item) => item.status === 'bought')
  const consumableById = new Map((consumables ?? []).map((item) => [item.id, item]))
  const packLine = (item: { consumableId: string; quantity: number; unit: string }) => {
    const material = consumableById.get(item.consumableId)
    return shoppingPackText({
      quantity: item.quantity,
      unit: item.unit,
      packQuantity: material?.packQuantity,
      packUnit: material?.packUnit,
      materialUnit: material?.unit,
    })
  }

  return (
    <Screen title="Список покупок" help="shopping" back="/more" tab="/more">
      <p className="hint">
        Рассчитанные покупки из плана — только материалы работ, до которых не больше двух недель. Один материал — одна строка.
        Нажмите название в «К покупке»: после подтверждения, что материал положили на обычное место, он попадёт в запас.
        Если в справочнике задана фасовка, под количеством видно размер упаковки. «В „Возьми“» копирует позиции «к покупке» в буфер
        (только строки товаров, без заголовка) — затем в «Возьми»: «Вставить список → Из буфера».
      </p>
      <div className="actions">
        <ActionButton
          onRun={async () => {
            setError('')
            setNotice('')
            try {
              const drafts = await draftsFromPlan()
              if (drafts.length === 0) {
                setNotice('Сейчас нет покупок на ближайшие две недели с заполненным запасом и количеством упаковок.')
                return
              }
              const result = await addToShoppingList(drafts)
              setNotice(
                result.added + result.updated > 0
                  ? `Добавлено ${result.added}, обновлено ${result.updated}.`
                  : 'Все рассчитанные покупки уже в списке.',
              )
            } catch (caught) {
              setError(errorText(caught))
            }
          }}
        >
          Добавить рассчитанные
        </ActionButton>
        <ActionButton
          secondary
          disabled={open.length === 0}
          onRun={async () => {
            setError('')
            setNotice('')
            const lines = open.map((item) => {
              const material = consumableById.get(item.consumableId)
              return {
                name: item.name,
                quantity: item.quantity,
                unit: item.unit,
                packQuantity: material?.packQuantity,
                packUnit: material?.packUnit,
                materialUnit: material?.unit,
              }
            })
            const text = shoppingVoimiText(lines)
            if (!text.trim()) {
              setNotice('В «К покупке» сейчас пусто.')
              return
            }
            try {
              const how = await copyVoimiList(text)
              if (how === 'manual') {
                setManualText(text)
                return
              }
              setNotice(
                `Скопировано ${open.length} поз. Откройте «Возьми» → Вставить список → Из буфера.`,
              )
            } catch (caught) {
              setError(errorText(caught))
            }
          }}
        >
          В «Возьми»
        </ActionButton>
      </div>
      {notice && <p className="notice">{notice}</p>}
      {error && <p className="error">{error}</p>}
      {items && list.length === 0 && <EmptyState>Список пуст. В карточке работы нажмите «В «Купить»» или добавьте рассчитанные здесь.</EmptyState>}
      {open.length > 0 && (
        <section>
          <h2 className="section-title">К покупке</h2>
          <ul className="list">
            {open.map((item) => {
              const pack = packLine(item)
              return (
                <li key={item.id} className="list-row">
                  <button
                    type="button"
                    className="button-link"
                    onClick={() => setPlaceAsk(item)}
                  >
                    {item.name}
                    <span className="muted">
                      {' '}
                      {pack ?? shoppingQuantityText(item)} · {SHOPPING_STATUS[item.status]}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {bought.length > 0 && (
        <section>
          <h2 className="section-title">Куплено</h2>
          <ul className="list">
            {bought.map((item) => {
              const pack = packLine(item)
              return (
                <li key={item.id} className="list-row">
                  <span>
                    <strong>{item.name}</strong>{' '}
                    <span className="muted">
                      {pack ?? shoppingQuantityText(item)} · {SHOPPING_STATUS[item.status]}
                    </span>
                  </span>
                  <span className="actions">
                    <ActionButton
                      secondary
                      onRun={async () => {
                        await repo.update('shoppingItems', item.id, { status: 'toBuy' }, item.revision)
                      }}
                    >
                      Снова к покупке
                    </ActionButton>
                    <ActionButton
                      secondary
                      onRun={async () => {
                        if (!confirm(`Убрать «${item.name}» из списка?`)) return
                        await repo.remove('shoppingItems', item.id, item.revision)
                      }}
                    >
                      Убрать
                    </ActionButton>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {placeAsk &&
        createPortal(
          <ConfirmDialog
            title="Положили на место?"
            message={(() => {
              const material = consumableById.get(placeAsk.consumableId)
              const place = material?.place?.trim()
              const amount = packLine(placeAsk) ?? shoppingQuantityText(placeAsk)
              return place
                ? `«${placeAsk.name}» (${amount}) положили туда, где материал обычно лежит: ${place}? После подтверждения это количество добавится в запас.`
                : `«${placeAsk.name}» (${amount}) положили на место хранения? Место в карточке материала не указано. После подтверждения это количество добавится в запас.`
            })()}
            confirmLabel="Положили"
            cancelLabel="Ещё не положили"
            onCancel={() => setPlaceAsk(null)}
            onConfirm={() => {
              const item = placeAsk
              setPlaceAsk(null)
              void confirmPurchasePlaced(item).catch((caught) => setError(errorText(caught)))
            }}
          />,
          document.body,
        )}
      {manualText !== null &&
        createPortal(
          <div className="dialog-backdrop" role="presentation">
            <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="voimi-manual-title">
              <h2 id="voimi-manual-title">Скопируйте для «Возьми»</h2>
              <p>Буфер и «Поделиться» недоступны. Выделите текст и скопируйте, затем вставьте в «Возьми».</p>
              <textarea className="input" rows={8} readOnly value={manualText} onFocus={(event) => event.currentTarget.select()} />
              <div className="actions dialog-actions">
                <ActionButton
                  onRun={async () => {
                    if (await copyText(manualText)) {
                      setManualText(null)
                      setNotice('Скопировано. Откройте «Возьми» → вставить список из буфера.')
                      return
                    }
                    setError('Не удалось скопировать. Выделите текст вручную.')
                  }}
                >
                  Скопировать
                </ActionButton>
                <button type="button" className="button secondary" onClick={() => setManualText(null)}>
                  Закрыть
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </Screen>
  )
}
