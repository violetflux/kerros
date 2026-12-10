import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ExternalStore } from '../src'
import { bindStore, Store } from '../src'
import { act, render } from './render'

interface CounterSnapshot {
  count: number
  ignored: number
}

interface CounterStore {
  getSnapshot: () => CounterSnapshot
  listenerCount: () => number
  setSnapshot: (snapshot: CounterSnapshot) => void
  subscribe: (listener: () => void) => () => void
}

function createCounterStore(count: number): CounterStore {
  let snapshot = { count, ignored: 0 }
  const listeners = new Set<() => void>()

  return {
    getSnapshot: () => snapshot,
    listenerCount: () => listeners.size,
    setSnapshot: nextSnapshot => {
      snapshot = nextSnapshot

      for (const listener of listeners)
        listener()
    },
    subscribe: listener => {
      listeners.add(listener)

      return () => listeners.delete(listener)
    },
  }
}

describe('bindStore', () => {
  it('selects directly from the provided external Store', async () => {
    const store = createCounterStore(1)
    const [
      useCounter,
      CounterProvider,
      useCounterInstance,
    ] = bindStore<CounterStore>('Counter')
    let selectedStore: CounterStore | undefined
    let renders = 0

    const Counter = () => {
      const { count } = useCounter(s => ({ count: s.count }))
      selectedStore = useCounterInstance()
      renders += 1
      return <span>{count}</span>
    }

    const view = await render(
      <CounterProvider store={store}>
        <Counter />
      </CounterProvider>,
    )
    const initialRenders = renders

    expect(view.container.textContent).toBe('1')
    expect(selectedStore).toBe(store)
    expect(store.listenerCount()).toBe(1)

    await act(() => store.setSnapshot({ count: 1, ignored: 1 }))

    expect(renders).toBe(initialRenders)

    await act(() => store.setSnapshot({ count: 2, ignored: 1 }))

    expect(view.container.textContent).toBe('2')
    expect(renders).toBeGreaterThan(initialRenders)

    await view.unmount()

    expect(store.listenerCount()).toBe(0)
  })

  it('switches subscriptions when the Provider Store changes', async () => {
    const firstStore = createCounterStore(1)
    const secondStore = createCounterStore(10)
    const [useCounter, CounterProvider] = bindStore<CounterStore>('Counter')

    const Counter = () => {
      const { count } = useCounter(s => ({ count: s.count }))
      return <span>{count}</span>
    }

    const view = await render(
      <CounterProvider store={firstStore}>
        <Counter />
      </CounterProvider>,
    )

    expect(firstStore.listenerCount()).toBe(1)

    await view.rerender(
      <CounterProvider store={secondStore}>
        <Counter />
      </CounterProvider>,
    )

    expect(view.container.textContent).toBe('10')
    expect(firstStore.listenerCount()).toBe(0)
    expect(secondStore.listenerCount()).toBe(1)

    await act(() => firstStore.setSnapshot({ count: 2, ignored: 0 }))

    expect(view.container.textContent).toBe('10')
  })

  it('reads the external Store snapshot during SSR', () => {
    const store = createCounterStore(3)
    const [useCounter, CounterProvider] = bindStore<CounterStore>('Counter')

    const Counter = () => {
      const { count } = useCounter(s => ({ count: s.count }))
      return <span>{count}</span>
    }

    const html = renderToString(
      <CounterProvider store={store}>
        <Counter />
      </CounterProvider>,
    )

    expect(html).toContain('3')
  })

  it('throws a clear error outside its matching Provider', () => {
    const [useCounter] = bindStore<CounterStore>('Counter')

    const OutsideProvider = () => {
      useCounter(s => ({ count: s.count }))
      return null
    }

    expect(() => renderToString(<OutsideProvider />)).toThrow(
      'Kerros store hook must be used within its matching Provider',
    )
  })

  it('preserves this on prototype methods of custom ExternalStore classes', async () => {
    class PrototypeCounter implements ExternalStore<CounterSnapshot> {
      private readonly listeners = new Set<() => void>()
      private snapshot: CounterSnapshot

      public constructor(count: number) {
        this.snapshot = { count, ignored: 0 }
      }

      public getSnapshot() {
        return this.snapshot
      }

      public increment() {
        this.snapshot = { ...this.snapshot, count: this.snapshot.count + 1 }
        for (const listener of this.listeners)
          listener()
      }

      public subscribe(listener: () => void) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      }
    }

    const store = new PrototypeCounter(5)
    const [useCounter] = bindStore(store)

    const Counter = () => {
      const { count } = useCounter()
      return <span>{count}</span>
    }

    const view = await render(<Counter />)

    expect(view.container.textContent).toBe('5')

    await act(() => store.increment())

    expect(view.container.textContent).toBe('6')
  })

  it('supports default external Store bindings with optional Provider overrides', async () => {
    const defaultStore = createCounterStore(2)
    const overrideStore = createCounterStore(20)
    const [useCounter, CounterProvider, useCounterInstance] = bindStore(defaultStore)
    let seenDefault: CounterStore | undefined
    let seenOverride: CounterStore | undefined

    const Outside = () => {
      const { count } = useCounter()
      seenDefault = useCounterInstance()
      return <span data-outside>{count}</span>
    }

    const Inside = () => {
      const { count } = useCounter()
      seenOverride = useCounterInstance()
      return <span data-inside>{count}</span>
    }

    const view = await render(
      <div>
        <Outside />
        <CounterProvider store={overrideStore}>
          <Inside />
        </CounterProvider>
      </div>,
    )

    expect(seenDefault).toBe(defaultStore)
    expect(seenOverride).toBe(overrideStore)
    expect(view.container.querySelector('[data-outside]')?.textContent).toBe('2')
    expect(view.container.querySelector('[data-inside]')?.textContent).toBe('20')

    await act(() => defaultStore.setSnapshot({ count: 3, ignored: 0 }))

    expect(view.container.querySelector('[data-outside]')?.textContent).toBe('3')
    expect(view.container.querySelector('[data-inside]')?.textContent).toBe('20')
  })
})

describe('Store base class', () => {
  interface PermissionState {
    account?: {
      name: string
      roles: string[]
    }
  }

  class PermissionStore extends Store<PermissionState> {
    private readonly _routes = {
      admin: '/',
      denied: '/denied',
    } as const

    public constructor(account?: PermissionState['account']) {
      super({ account })
    }

    public get defaultRoute() {
      return this.hasRole('admin') ? this._routes.admin : this._internalHelper()
    }

    public clear = () => {
      this.setState({ account: undefined })
    }

    public hasRole(role: string) {
      return Boolean(this.state.account?.roles.includes(role))
    }

    public setAccount(account?: PermissionState['account']) {
      this.setState({ account })
    }

    private _internalHelper() {
      return this._routes.denied
    }
  }

  it('tracks state, public getters, and methods while hiding private members', async () => {
    const permissionStore = new PermissionStore({
      name: 'Alice',
      roles: ['admin'],
    })
    const [usePermission, PermissionProvider] = bindStore(permissionStore)
    let routeRenders = 0
    let roleRenders = 0
    let actionRenders = 0

    expect(PermissionProvider.displayName).toBe('PermissionProvider')
    expect('_routes' in permissionStore.getSnapshot()).toBe(false)
    expect('_internalHelper' in permissionStore.getSnapshot()).toBe(false)
    expect('getSnapshot' in permissionStore.getSnapshot()).toBe(false)
    expect('subscribe' in permissionStore.getSnapshot()).toBe(false)

    const RouteView = () => {
      const { defaultRoute } = usePermission()
      routeRenders += 1
      return <span data-route>{defaultRoute}</span>
    }

    const RoleView = () => {
      const { hasRole } = usePermission()
      roleRenders += 1
      return <span data-role>{String(hasRole('admin'))}</span>
    }

    const ClearButton = () => {
      const { clear } = usePermission()
      actionRenders += 1
      return <button onClick={clear} type="button">clear</button>
    }

    const view = await render(
      <div>
        <RouteView />
        <RoleView />
        <ClearButton />
      </div>,
    )
    const initialRouteRenders = routeRenders
    const initialRoleRenders = roleRenders
    const initialActionRenders = actionRenders

    expect(view.container.querySelector('[data-route]')?.textContent).toBe('/')
    expect(view.container.querySelector('[data-role]')?.textContent).toBe('true')

    // Setting the exact same account reference is a pure no-op
    const currentAccount = permissionStore.getSnapshot().account
    const previousSnapshot = permissionStore.getSnapshot()
    await act(() => permissionStore.setAccount(currentAccount))
    expect(permissionStore.getSnapshot()).toBe(previousSnapshot)
    expect(routeRenders).toBe(initialRouteRenders)
    expect(roleRenders).toBe(initialRoleRenders)

    // Changing account while defaultRoute stays '/' skips RouteView and stable arrow action ClearButton
    await act(() => permissionStore.setAccount({
      name: 'Bob',
      roles: ['admin'],
    }))
    expect(routeRenders).toBe(initialRouteRenders)
    expect(actionRenders).toBe(initialActionRenders)
    expect(roleRenders).toBe(initialRoleRenders + 1)

    // Changing roles so defaultRoute becomes '/denied' updates both RouteView and RoleView
    await act(() => permissionStore.setAccount({
      name: 'Bob',
      roles: ['member'],
    }))
    expect(view.container.querySelector('[data-route]')?.textContent).toBe('/denied')
    expect(view.container.querySelector('[data-role]')?.textContent).toBe('false')
    expect(routeRenders).toBe(initialRouteRenders + 1)

    // Invoking arrow method from tracked snapshot updates state cleanly
    await act(() => {
      view.container.querySelector('button')?.click()
    })
    expect(permissionStore.getSnapshot().account).toBeUndefined()
  })

  it('supports functional setState patches and empty initial state', () => {
    class CounterStore extends Store<{ count: number }> {
      public constructor() {
        super({ count: 1 })
      }

      public increment() {
        this.setState(previous => ({ count: previous.count + 1 }))
      }
    }

    class StatelessStore extends Store {
      public ping() {
        return 'pong'
      }
    }

    const counter = new CounterStore()
    counter.increment()
    expect(counter.getSnapshot().count).toBe(2)

    const stateless = new StatelessStore()
    expect(stateless.getSnapshot().ping()).toBe('pong')
  })
})
