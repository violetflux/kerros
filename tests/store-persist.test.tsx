import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PersistStorage, QueryClientLike, QueryOptionsLike, StoreQueryKey } from '../src'
import { bindStore, fromQuery, Store } from '../src'
import { act, render } from './render'

interface FakeAccount {
  id: string
  name: string
}

function createFakeQueryClient() {
  const data = new Map<string, unknown>()
  const listeners = new Set<() => void>()

  const client: QueryClientLike & {
    clear: () => void
    listenerCount: () => number
    setQueryData: <TData>(queryKey: StoreQueryKey, value: TData) => void
  } = {
    clear: () => {
      data.clear()
      for (const listener of listeners)
        listener()
    },
    getQueryCache: () => ({
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }),
    getQueryData: <TData = unknown>(queryKey: StoreQueryKey) => (
      data.get(JSON.stringify(queryKey)) as TData | undefined
    ),
    listenerCount: () => listeners.size,
    setQueryData: (queryKey, value) => {
      data.set(JSON.stringify(queryKey), value)
      for (const listener of listeners)
        listener()
    },
  }

  return client
}

describe('Store field-level persistence and external sources', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it('persists managed fields to localStorage or sessionStorage while skipping memory-only fields', () => {
    class UnitPreferenceStore extends Store<{ unitId: string, tempCount: number }> {
      public constructor() {
        super(
          { unitId: 'default-unit', tempCount: 0 },
          [
            {
              key: 'unitId',
              storage: { store: 'session', key: 'kerros-session-unit' },
            },
          ],
        )
      }

      public bumpTemp() {
        this.setState(prev => ({ tempCount: prev.tempCount + 1 }))
      }

      public resetUnit() {
        this.resetState(['unitId'])
      }

      public setUnit(unitId: string) {
        this.setState({ unitId })
      }
    }

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const store = new UnitPreferenceStore()
    expect(store.getSnapshot().unitId).toBe('default-unit')
    expect('resetState' in store.getSnapshot()).toBe(false)
    expect('setState' in store.getSnapshot()).toBe(false)

    // Updating a non-persisted field never writes to Web Storage
    store.bumpTemp()
    expect(setItemSpy).not.toHaveBeenCalled()

    store.setUnit('unit-7')
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(window.localStorage.getItem('kerros-session-unit')).toBeNull()
    expect(window.sessionStorage.getItem('kerros-session-unit')).not.toBeNull()

    const hydrated = new UnitPreferenceStore()
    expect(hydrated.getSnapshot().unitId).toBe('unit-7')

    hydrated.bumpTemp()
    hydrated.resetUnit()
    expect(hydrated.getSnapshot()).toMatchObject({
      unitId: 'default-unit',
      tempCount: 1,
    })
    expect(window.sessionStorage.getItem('kerros-session-unit')).toBeNull()

    setItemSpy.mockRestore()
  })

  it('round-trips Date, Map, Set, and plain { v, s } objects without envelope collisions', () => {
    interface SessionPayload {
      expiresAt: Date
      meta: Map<string, number>
      plain: { v: number, s: string }
      roles: Set<string>
    }

    class ComplexStore extends Store<{ payload?: SessionPayload }> {
      public constructor() {
        super([
          {
            key: 'payload',
            storage: 'kerros-complex-payload',
          },
        ])
      }

      public clear() {
        this.resetState()
      }

      public setPayload(payload?: SessionPayload) {
        this.setState({ payload })
      }
    }

    const expiresAt = new Date('2030-05-01T12:00:00.000Z')
    const writer = new ComplexStore()
    writer.setPayload({
      expiresAt,
      meta: new Map([['page', 3]]),
      plain: { v: 1, s: 'user-value' },
      roles: new Set(['admin', 'reviewer']),
    })

    const reader = new ComplexStore()
    const restored = reader.getSnapshot().payload
    expect(restored?.expiresAt).toBeInstanceOf(Date)
    expect(restored?.expiresAt.toISOString()).toBe(expiresAt.toISOString())
    expect(restored?.roles).toEqual(new Set(['admin', 'reviewer']))
    expect(restored?.meta).toEqual(new Map([['page', 3]]))
    expect(restored?.plain).toEqual({ v: 1, s: 'user-value' })

    writer.setPayload(undefined)
    expect(window.localStorage.getItem('kerros-complex-payload')).toBeNull()

    writer.setPayload({
      expiresAt,
      meta: new Map(),
      plain: { v: 2, s: 'next' },
      roles: new Set(),
    })
    writer.clear()
    expect(writer.getSnapshot().payload).toBeUndefined()
    expect(window.localStorage.getItem('kerros-complex-payload')).toBeNull()
  })

  it('enforces ttl, expiresAt, version migration, and corrupt cache cleanup', () => {
    const backing = new Map<string, string>()
    const onError = vi.fn()
    const driver: PersistStorage = {
      getItem: key => backing.get(key) ?? null,
      removeItem: (key) => {
        backing.delete(key)
      },
      setItem: (key, value) => {
        backing.set(key, value)
      },
    }

    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'))

    class AuthTokenStore extends Store<{
      filter: string
      sign?: { expiresAt: Date, token: string }
    }> {
      public constructor(migrateEnabled = true) {
        super([
          {
            expiresAt: sign => sign.expiresAt,
            key: 'sign',
            onError,
            storage: { key: 'auth-key', store: driver },
          },
          {
            initialValue: 'all',
            key: 'filter',
            migrate: migrateEnabled
              ? (persisted, oldVersion) => (
                  oldVersion === 1 && typeof persisted === 'string'
                    ? `v2:${persisted}`
                    : undefined
                )
              : undefined,
            onError,
            storage: { key: 'filter-key', store: driver },
            ttl: 5_000,
            version: 2,
          },
        ])
      }

      public setFilter(filter: string) {
        this.setState({ filter })
      }

      public setSign(sign: { expiresAt: Date, token: string }) {
        this.setState({ sign })
      }
    }

    try {
      const first = new AuthTokenStore()
      first.setSign({
        expiresAt: new Date('2026-06-01T00:00:10.000Z'),
        token: 'tk-valid',
      })
      first.setFilter('active')

      vi.advanceTimersByTime(3_000)
      const mid = new AuthTokenStore()
      expect(mid.getSnapshot().sign?.token).toBe('tk-valid')
      expect(mid.getSnapshot().filter).toBe('active')

      // Advance past filter ttl (5s) while sign (10s) remains valid
      vi.advanceTimersByTime(3_000)
      const afterTtl = new AuthTokenStore()
      expect(afterTtl.getSnapshot().filter).toBe('all')
      expect(backing.has('filter-key')).toBe(false)
      expect(afterTtl.getSnapshot().sign?.token).toBe('tk-valid')

      // Advance past sign.expiresAt
      vi.advanceTimersByTime(5_000)
      const afterSignExpire = new AuthTokenStore()
      expect(afterSignExpire.getSnapshot().sign).toBeUndefined()
      expect(backing.has('auth-key')).toBe(false)

      // Writing an already-expired value removes the entry instead of persisting stale data
      afterSignExpire.setSign({
        expiresAt: new Date('2026-05-31T23:59:59.000Z'),
        token: 'tk-expired',
      })
      expect(backing.has('auth-key')).toBe(false)

      // Version upgrade via migrate vs incompatible version cleanup
      backing.set('filter-key', JSON.stringify({ __k: 1, v: 1, s: 'legacy' }))
      expect(new AuthTokenStore(true).getSnapshot().filter).toBe('v2:legacy')

      backing.set('filter-key', JSON.stringify({ __k: 1, v: 1, s: 'legacy' }))
      expect(new AuthTokenStore(false).getSnapshot().filter).toBe('all')
      expect(backing.has('filter-key')).toBe(false)

      // Legacy raw non-envelope value and broken JSON are automatically cleaned up
      backing.set('filter-key', JSON.stringify({ legacyPlainObject: true }))
      expect(new AuthTokenStore().getSnapshot().filter).toBe('all')
      expect(backing.has('filter-key')).toBe(false)

      backing.set('auth-key', '{corrupt-json')
      expect(new AuthTokenStore().getSnapshot().sign).toBeUndefined()
      expect(backing.has('auth-key')).toBe(false)
      expect(onError).toHaveBeenCalledTimes(1)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('synchronizes cross-tab StorageEvent updates while subscribed and reconciles passively after unmount', async () => {
    class SharedAuthStore extends Store<{ token: string }> {
      public constructor() {
        super([
          {
            initialValue: 'guest',
            key: 'token',
            storage: 'kerros-shared-auth',
          },
        ])
      }

      public get isLogin() {
        return this.state.token !== 'guest'
      }
    }

    const store = new SharedAuthStore()
    const [useSharedAuth, SharedAuthProvider] = bindStore<SharedAuthStore>('SharedAuth')

    const TokenBadge = () => {
      const { token } = useSharedAuth()
      return <span>{token}</span>
    }

    const view = await render(
      <SharedAuthProvider store={store}>
        <TokenBadge />
      </SharedAuthProvider>,
    )
    expect(view.container.textContent).toBe('guest')

    window.localStorage.setItem(
      'kerros-shared-auth',
      JSON.stringify({ __k: 1, v: 0, s: 'cross-tab-token' }),
    )
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

    await act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'kerros-shared-auth',
        storageArea: window.localStorage,
      }))
    })

    expect(view.container.textContent).toBe('cross-tab-token')
    expect(setItemSpy).not.toHaveBeenCalled()

    // sessionStorage events never mutate localStorage-backed fields
    await act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'kerros-shared-auth',
        storageArea: window.sessionStorage,
      }))
    })
    expect(view.container.textContent).toBe('cross-tab-token')

    setItemSpy.mockRestore()
    await act(() => {
      window.localStorage.clear()
      window.dispatchEvent(new StorageEvent('storage', {
        key: null,
        storageArea: window.localStorage,
      }))
    })
    expect(view.container.textContent).toBe('guest')

    // After unmounting all subscribers, window listener is auto-removed while passive reads still reconcile
    await view.unmount()
    window.localStorage.setItem(
      'kerros-shared-auth',
      JSON.stringify({ __k: 1, v: 0, s: 'passive-login-token' }),
    )
    expect(store.isLogin).toBe(true)
    expect(store.getSnapshot().token).toBe('passive-login-token')
  })

  it('auto-manages fromQuery subscriptions by ref-count and keeps source truth across resetState', async () => {
    const queryClient = createFakeQueryClient()
    const profileOptions: QueryOptionsLike<FakeAccount> = {
      queryFn: () => Promise.resolve({ id: 'u-1', name: 'Alice' }),
      queryKey: ['account', 'profile'],
    }
    queryClient.setQueryData(profileOptions.queryKey, { id: 'u-1', name: 'Alice' })

    class PermissionStore extends Store<{
      account?: FakeAccount
      selectedUnitId?: string
    }> {
      public constructor() {
        super([
          {
            key: 'account',
            source: fromQuery(queryClient, profileOptions),
          },
          {
            key: 'selectedUnitId',
            storage: 'kerros-selected-unit',
          },
        ])
      }

      public get accountName() {
        return this.state.account?.name ?? 'anonymous'
      }

      public reset() {
        this.resetState()
      }

      public selectUnit(unitId: string) {
        this.setState({ selectedUnitId: unitId })
      }
    }

    const store = new PermissionStore()
    const [usePermission, PermissionProvider] = bindStore<PermissionStore>('Permission')

    // Zero active subscriptions before mount and during SSR (zero server memory leak)
    expect(queryClient.listenerCount()).toBe(0)
    expect(store.accountName).toBe('Alice')

    const ProfileBanner = () => {
      const { accountName, selectedUnitId } = usePermission()
      return <span>{`${accountName}:${selectedUnitId ?? 'none'}`}</span>
    }

    const ssrHtml = renderToString(
      <PermissionProvider store={store}>
        <ProfileBanner />
      </PermissionProvider>,
    )
    expect(ssrHtml).toContain('Alice:none')
    expect(queryClient.listenerCount()).toBe(0)

    // Imperative query update while unmounted is reconciled lazily on passive read
    queryClient.setQueryData(profileOptions.queryKey, { id: 'u-1', name: 'Alice2' })
    expect(store.accountName).toBe('Alice2')

    const view = await render(
      <PermissionProvider store={store}>
        <ProfileBanner />
      </PermissionProvider>,
    )
    expect(queryClient.listenerCount()).toBe(1)
    expect(view.container.textContent).toBe('Alice2:none')

    await act(() => store.selectUnit('unit-1'))
    expect(view.container.textContent).toBe('Alice2:unit-1')

    // resetState clears local persisted fields while keeping source-backed fields aligned with queryClient
    await act(() => store.reset())
    expect(view.container.textContent).toBe('Alice2:none')
    expect(window.localStorage.getItem('kerros-selected-unit')).toBeNull()

    await act(() => {
      queryClient.setQueryData(profileOptions.queryKey, { id: 'u-2', name: 'Bob' })
    })
    expect(view.container.textContent).toBe('Bob:none')

    await act(() => queryClient.clear())
    expect(view.container.textContent).toBe('anonymous:none')

    // Unmounting last consumer detaches external query subscription automatically without dispose()
    await view.unmount()
    expect(queryClient.listenerCount()).toBe(0)

    // Passive external changes while unmounted are reconciled before sampling selector baseline
    queryClient.setQueryData(profileOptions.queryKey, { id: 'u-3', name: 'Carol' })
    const observedNames: Array<[string, string]> = []
    const unsubName = store.subscribe(
      s => s.accountName,
      (next, previous) => {
        observedNames.push([next, previous])
      },
    )
    expect(queryClient.listenerCount()).toBe(1)

    queryClient.setQueryData(profileOptions.queryKey, { id: 'u-3', name: 'Carol2' })
    expect(observedNames).toEqual([['Carol2', 'Carol']])

    unsubName()
    expect(queryClient.listenerCount()).toBe(0)
  })
})
