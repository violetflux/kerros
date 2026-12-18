import path from 'node:path'
import { renderToString } from 'react-dom/server'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import type { ExternalStore } from '../src'
import { bindStore, shallowEqual, Store } from '../src'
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
    const [useCounter, CounterProvider] = bindStore<PrototypeCounter>('Counter')

    const Counter = () => {
      const { count } = useCounter()
      return <span>{count}</span>
    }

    const view = await render(
      <CounterProvider store={store}>
        <Counter />
      </CounterProvider>,
    )

    expect(view.container.textContent).toBe('5')

    await act(() => store.increment())

    expect(view.container.textContent).toBe('6')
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
    const [usePermission, PermissionProvider] = bindStore<PermissionStore>('Permission')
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
      <PermissionProvider store={permissionStore}>
        <RouteView />
        <RoleView />
        <ClearButton />
      </PermissionProvider>,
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

  it('binds public methods so destructured calls outside React keep `this`', () => {
    const permissionStore = new PermissionStore({
      name: 'Alice',
      roles: ['admin'],
    })
    const { clear, defaultRoute, hasRole, setAccount } = permissionStore

    expect(defaultRoute).toBe('/')
    expect(hasRole('admin')).toBe(true)

    setAccount({ name: 'Bob', roles: ['member'] })
    expect(hasRole('admin')).toBe(false)
    expect(permissionStore.defaultRoute).toBe('/denied')

    clear()
    expect(permissionStore.getSnapshot().account).toBeUndefined()

    // Bound methods stay non-enumerable so they never leak into the snapshot as state
    expect(Object.keys(permissionStore)).not.toContain('hasRole')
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

  it('preserves Go-to-Definition targets and JSDoc on destructured Store members', () => {
    const entryFile = path.resolve(__dirname, '__virtual_store_definition__.ts')
    const entrySource = [
      'import { bindStore, Store } from \'../src\'',
      'interface AuthState { token?: string }',
      'class AuthStore extends Store<AuthState> {',
      '  /** 当前是否已登录 */',
      '  public get isLogin() { return Boolean(this.state.token) }',
      '  /** 校验指定角色权限 */',
      '  public hasRole(role: string) { return role === this.state.token }',
      '}',
      'const [useAuth] = bindStore<AuthStore>(\'Auth\')',
      'export function useCheck() {',
      '  const { isLogin, hasRole } = useAuth()',
      '  return isLogin && hasRole(\'admin\')',
      '}',
    ].join('\n')

    const configPath = path.resolve(__dirname, '../tsconfig.json')
    const configFile = ts.readConfigFile(configPath, ts.sys.readFile)
    const parsed = ts.parseJsonConfigFileContent(
      configFile.config,
      ts.sys,
      path.dirname(configPath),
    )

    const readFile = (fileName: string) => (
      path.resolve(fileName) === entryFile ? entrySource : ts.sys.readFile(fileName)
    )
    const fileExists = (fileName: string) => (
      path.resolve(fileName) === entryFile || ts.sys.fileExists(fileName)
    )

    const service = ts.createLanguageService({
      fileExists,
      getCompilationSettings: () => parsed.options,
      getCurrentDirectory: () => path.dirname(configPath),
      getDefaultLibFileName: options => ts.getDefaultLibFilePath(options),
      getScriptFileNames: () => [...parsed.fileNames, entryFile],
      getScriptSnapshot: (fileName) => {
        const text = readFile(fileName)
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
      },
      getScriptVersion: () => '1',
      readDirectory: ts.sys.readDirectory,
      readFile,
    })

    const destructureStart = entrySource.indexOf('const { isLogin, hasRole }')
    const isLoginOffset = entrySource.indexOf('isLogin', destructureStart) + 1
    const hasRoleOffset = entrySource.indexOf('hasRole', destructureStart) + 1
    const hookCallOffset = entrySource.indexOf('useAuth()', destructureStart) + 1

    const hookCallDefs = service.getDefinitionAtPosition(entryFile, hookCallOffset)
    const isLoginDefs = service.getDefinitionAtPosition(entryFile, isLoginOffset)
    const hasRoleDefs = service.getDefinitionAtPosition(entryFile, hasRoleOffset)
    const isLoginDoc = ts.displayPartsToString(
      service.getQuickInfoAtPosition(entryFile, isLoginOffset)?.documentation,
    )
    const hasRoleDoc = ts.displayPartsToString(
      service.getQuickInfoAtPosition(entryFile, hasRoleOffset)?.documentation,
    )

    expect(hookCallDefs).toHaveLength(1)
    expect(hookCallDefs?.[0]?.fileName).toBe(entryFile)
    expect(hookCallDefs?.[0]?.name).toBe('useAuth')

    expect(isLoginDefs?.[0]?.fileName).toBe(entryFile)
    expect(isLoginDefs?.[0]?.name).toBe('isLogin')
    expect(isLoginDoc).toBe('当前是否已登录')

    expect(hasRoleDefs?.[0]?.fileName).toBe(entryFile)
    expect(hasRoleDefs?.[0]?.name).toBe('hasRole')
    expect(hasRoleDoc).toBe('校验指定角色权限')
  })

  it('subscribes to selected state or getters with (next, previous), equalityFn, immediate, and reentrant safety', () => {
    interface SessionState {
      account?: { id: string, name: string }
      token?: string
      unitId?: string
    }

    class SessionStore extends Store<SessionState> {
      public constructor(initial: SessionState = {}) {
        super(initial)
      }

      public get defaultRoute(): '/' | '/login' {
        return this.state.token ? '/' : '/login'
      }

      public patch(next: Partial<SessionState>) {
        this.setState(next)
      }
    }

    const store = new SessionStore({
      account: { id: '1', name: 'Alice' },
      token: 'tok-1',
      unitId: 'u-1',
    })

    // 1. Default Object.is selector skips unrelated updates and delivers typed (next, previous)
    const tokenTransitions: Array<[string | undefined, string | undefined]> = []
    const routeTransitions: Array<['/' | '/login', '/' | '/login']> = []
    const unsubToken = store.subscribe(
      s => s.token,
      (next, previous) => {
        tokenTransitions.push([next, previous])
      },
    )
    const unsubRoute = store.subscribe(
      s => s.defaultRoute,
      (next, previous) => {
        const typedPrev: '/' | '/login' = previous
        routeTransitions.push([next, typedPrev])
      },
    )

    // Unrelated account refresh does not wake token or route subscribers
    store.patch({ account: { id: '1', name: 'Alice Updated' } })
    expect(tokenTransitions).toEqual([])
    expect(routeTransitions).toEqual([])

    // Changing token while defaultRoute stays '/' wakes only the token subscriber
    store.patch({ token: 'tok-2' })
    expect(tokenTransitions).toEqual([['tok-2', 'tok-1']])
    expect(routeTransitions).toEqual([])

    // Clearing token updates both token and computed defaultRoute
    store.patch({ token: undefined })
    expect(tokenTransitions).toEqual([
      ['tok-2', 'tok-1'],
      [undefined, 'tok-2'],
    ])
    expect(routeTransitions).toEqual([['/login', '/']])

    unsubToken()
    unsubRoute()

    // 2. Multi-field object selector with shallowEqual + immediate: true (previous is undefined on initial call)
    const sliceCalls: Array<[{ route: '/' | '/login', unitId?: string }, { route: '/' | '/login', unitId?: string } | undefined]> = []
    const unsubSlice = store.subscribe(
      s => ({ route: s.defaultRoute, unitId: s.unitId }),
      (next, previous) => {
        sliceCalls.push([next, previous])
      },
      { equalityFn: shallowEqual, immediate: true },
    )

    expect(sliceCalls).toEqual([
      [{ route: '/login', unitId: 'u-1' }, undefined],
    ])

    // Unrelated account update produces a fresh selector object, skipped by shallowEqual
    store.patch({ account: { id: '1', name: 'Ignored' } })
    expect(sliceCalls).toHaveLength(1)

    store.patch({ unitId: 'u-2' })
    expect(sliceCalls).toEqual([
      [{ route: '/login', unitId: 'u-1' }, undefined],
      [{ route: '/login', unitId: 'u-2' }, { route: '/login', unitId: 'u-1' }],
    ])
    unsubSlice()

    // 3. Reentrant setState, mid-notify unsubscribe, and mid-notify new subscription isolation
    const events: string[] = []
    let unsubPeer: () => void = () => undefined
    let lateCalled = 0

    const unsubDriver = store.subscribe(
      s => s.unitId,
      (next, previous) => {
        events.push(`driver:${previous}->${next}`)
        unsubPeer()

        // Newly added subscriber during notification must not fire for the current transition
        const unsubLate = store.subscribe(
          s => s.unitId,
          () => {
            lateCalled += 1
          },
        )

        if (next === 'u-3')
          store.patch({ unitId: 'u-4' })

        unsubLate()
      },
    )
    unsubPeer = store.subscribe(
      s => s.unitId,
      (next, previous) => {
        events.push(`peer:${previous}->${next}`)
      },
    )

    store.patch({ unitId: 'u-3' })
    expect(events).toEqual([
      'driver:u-2->u-3',
      'driver:u-3->u-4',
    ])
    expect(lateCalled).toBe(1)
    unsubDriver()
  })
})
