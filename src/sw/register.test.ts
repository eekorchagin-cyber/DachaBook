import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../sync/runner', () => ({ pauseSyncTransfers: vi.fn(), resumeSyncTransfers: vi.fn() }))

import { resumeSyncTransfers } from '../sync/runner'
import { updateApp } from './register'

const REMOTE = '9.9.9+20990101-0000'

type FakeWorker = {
  state: string
  postMessage: ReturnType<typeof vi.fn>
  addEventListener: (type: string, listener: () => void) => void
  fire: () => void
}

function makeWorker(state: string): FakeWorker {
  const listeners: (() => void)[] = []
  return {
    state,
    postMessage: vi.fn(),
    addEventListener: (_type, listener) => listeners.push(listener),
    fire: () => listeners.forEach((listener) => listener()),
  }
}

/** Подмена браузера: регистрация SW, контейнер, кэш, сеть и перезагрузка страницы. */
function setup(options: { waiting?: FakeWorker; installing?: FakeWorker; update?: () => Promise<unknown>; remote?: string } = {}) {
  const registration = {
    waiting: options.waiting ?? null,
    installing: options.installing ?? null,
    // По умолчанию update() не отвечает никогда — так ведёт себя iPhone, пока идёт установка.
    update: vi.fn(options.update ?? (() => new Promise<never>(() => undefined))),
    unregister: vi.fn(async () => true),
    updateFound: [] as (() => void)[],
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'updatefound') registration.updateFound.push(listener)
    },
  }
  const controlling: (() => void)[] = []
  const serviceWorker = {
    getRegistration: vi.fn(async () => registration),
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'controllerchange') controlling.push(listener)
    },
  }
  const caches = { keys: vi.fn(async () => ['dachabook-old']), delete: vi.fn(async () => true) }
  const reload = vi.fn()
  vi.stubGlobal('navigator', { serviceWorker })
  vi.stubGlobal('location', { reload })
  vi.stubGlobal('caches', caches)
  vi.stubGlobal('window', { caches })
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ version: options.remote ?? REMOTE }) })))
  return { registration, caches, reload, tookControl: () => controlling.forEach((listener) => listener()) }
}

/** Итог проверки: либо результат, либо текст ошибки, который увидит пользователь. */
const outcome = (pending: Promise<'latest' | 'reloading'>): Promise<string> =>
  pending.then(
    (result) => `ок:${result}`,
    (error: Error) => error.message,
  )

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(resumeSyncTransfers).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('проверка обновления', () => {
  it('включает уже скачанную версию, не дожидаясь ответа на update()', async () => {
    const ready = makeWorker('installed')
    const world = setup({ waiting: ready })
    const result = outcome(updateApp())
    await vi.advanceTimersByTimeAsync(0)
    expect(world.registration.update).not.toHaveBeenCalled()
    expect(ready.postMessage).toHaveBeenCalledWith('skip-waiting')
    world.tookControl()
    expect(await result).toBe('ок:reloading')
    expect(world.reload).toHaveBeenCalledOnce()
  })

  it('ждёт идущей установки, а не ответа на update()', async () => {
    const installing = makeWorker('installing')
    const world = setup({ installing })
    const result = outcome(updateApp())
    await vi.advanceTimersByTimeAsync(5_000)
    expect(world.registration.update).not.toHaveBeenCalled()
    installing.state = 'installed'
    world.registration.waiting = installing
    installing.fire()
    await vi.advanceTimersByTimeAsync(0)
    expect(installing.postMessage).toHaveBeenCalledWith('skip-waiting')
    world.tookControl()
    expect(await result).toBe('ок:reloading')
  })

  it('сообщает об ошибке, если update() не отвечает и установка не началась', async () => {
    const world = setup()
    const result = outcome(updateApp())
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await result).toBe('Не удалось скачать обновление. Оставьте программу на экране и повторите.')
    expect(world.reload).not.toHaveBeenCalled()
    expect(resumeSyncTransfers).toHaveBeenCalled()
  })

  it('продолжает ждать, если установка началась, пока update() не отвечало', async () => {
    const world = setup()
    const result = outcome(updateApp())
    await vi.advanceTimersByTimeAsync(3_000)
    const installing = makeWorker('installing')
    world.registration.installing = installing
    await vi.advanceTimersByTimeAsync(20_000)
    installing.state = 'installed'
    world.registration.waiting = installing
    installing.fire()
    await vi.advanceTimersByTimeAsync(0)
    expect(installing.postMessage).toHaveBeenCalledWith('skip-waiting')
    world.tookControl()
    expect(await result).toBe('ок:reloading')
    expect(world.reload).toHaveBeenCalledOnce()
  })

  it('не трогает офлайн-копию, если версия всё ещё скачивается', async () => {
    const world = setup({ installing: makeWorker('installing') })
    const result = outcome(updateApp())
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await result).toBe('Обновление ещё скачивается. Оставьте программу на экране и повторите через минуту.')
    expect(world.caches.keys).not.toHaveBeenCalled()
    expect(world.registration.unregister).not.toHaveBeenCalled()
    expect(world.reload).not.toHaveBeenCalled()
  })

  it('берёт сборку с сайта, если установка не удалась', async () => {
    const installing = makeWorker('installing')
    const world = setup({ installing })
    const result = outcome(updateApp())
    await vi.advanceTimersByTimeAsync(0)
    installing.state = 'redundant'
    world.registration.installing = null
    installing.fire()
    await vi.advanceTimersByTimeAsync(0)
    expect(world.caches.delete).toHaveBeenCalledWith('dachabook-old')
    expect(world.registration.unregister).toHaveBeenCalledOnce()
    expect(await result).toBe('ок:reloading')
  })

  it('запускает update(), когда ничего не скачивается, и ждёт начала установки', async () => {
    const world = setup({ update: async () => undefined })
    const result = outcome(updateApp())
    await vi.advanceTimersByTimeAsync(0)
    expect(world.registration.update).toHaveBeenCalledOnce()
    const installing = makeWorker('installing')
    world.registration.installing = installing
    world.registration.updateFound.forEach((listener) => listener())
    await vi.advanceTimersByTimeAsync(0)
    installing.state = 'installed'
    world.registration.waiting = installing
    installing.fire()
    await vi.advanceTimersByTimeAsync(0)
    expect(installing.postMessage).toHaveBeenCalledWith('skip-waiting')
    world.tookControl()
    expect(await result).toBe('ок:reloading')
  })

  it('берёт сборку с сайта, если после update() установка так и не началась', async () => {
    const world = setup({ update: async () => undefined })
    const result = outcome(updateApp())
    await vi.advanceTimersByTimeAsync(12_000)
    expect(world.caches.delete).toHaveBeenCalledWith('dachabook-old')
    expect(await result).toBe('ок:reloading')
  })

  it('ничего не делает, когда установлена последняя версия', async () => {
    const world = setup({ remote: __APP_VERSION__ })
    expect(await updateApp()).toBe('latest')
    expect(world.registration.update).not.toHaveBeenCalled()
    expect(world.reload).not.toHaveBeenCalled()
  })
})
