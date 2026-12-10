import type { Context, FC, PropsWithChildren } from 'react'
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react'
import { markToTrack } from './access-tracking'
import { Store } from './store'
import type { StoreSnapshot, StoreStatePatch } from './store'
import { useStoreValue } from './tracking'

export { Store }
export type { StoreSnapshot, StoreStatePatch }

declare const storeHookMarker: unique symbol
declare const storeGetterMarker: unique symbol
declare const storeInstanceHookMarker: unique symbol
declare const externalStoreProviderMarker: unique symbol

/** Store behavior options */
export interface StoreOptions {
  /** Automatically track properties read by selector-free Store hooks */
  tracking?: boolean
}

/** Store selector returning an object compared with shallow equality */
export type StoreSelector<TStore, TSelection extends object> = (
  store: TStore,
) => TSelection

/** Hook used by consumers to select Store fields */
export interface StoreHook<TStore> {
  /** Type-only Store hook identity */
  readonly [storeHookMarker]: TStore
  (): TStore
  <TSelection extends object>(
    selector: StoreSelector<TStore, TSelection>,
  ): TSelection
}

/** Supported identity for imperative Provider lookup */
export type StoreScope = string | number | symbol

/** Imperative reader for the latest committed Store snapshot */
export interface StoreGetter<TStore> {
  /** Type-only Store getter identity */
  readonly [storeGetterMarker]: TStore
  /** Read the most recently mounted Store */
  (): TStore
  /** Read the most recently mounted Store matching one scope */
  (scope: StoreScope): TStore
}

/** Provider created for a Store hook */
export type StoreProvider<TProps> = FC<PropsWithChildren<TProps & {
  /** Optional identity used by the imperative Store getter */
  scope?: StoreScope
}>>

/** Hook returning the exact external Store instance */
interface StoreInstanceHook<TStore> {
  /** Type-only Store instance hook identity */
  readonly [storeInstanceHookMarker]: TStore
  (): TStore
}

/** Provider carrying an existing external Store instance */
type ExternalStoreProvider<TStore> = FC<PropsWithChildren<{ store: TStore }>> & {
  /** Type-only external Store Provider identity */
  readonly [externalStoreProviderMarker]: TStore
}

/** Provider carrying an optional external Store override when bound with a default instance */
type DefaultExternalStoreProvider<TStore> = FC<PropsWithChildren<{ store?: TStore }>> & {
  /** Type-only external Store Provider identity */
  readonly [externalStoreProviderMarker]: TStore
}

/** Existing external Store contract supported by bindStore */
export interface ExternalStore<TSnapshot> {
  /** Read the current immutable snapshot */
  getSnapshot: () => TSnapshot
  /** Subscribe to snapshot changes */
  subscribe: (listener: () => void) => () => void
}

/** Extract the snapshot exposed by an external Store */
export type ExternalStoreSnapshot<TStore> = TStore extends ExternalStore<infer TSnapshot>
  ? TSnapshot
  : never

/** React bindings created for an existing external Store type */
export type StoreBinding<
  TStore extends ExternalStore<TSnapshot>,
  TSnapshot = ExternalStoreSnapshot<TStore>,
> = readonly [
  StoreHook<TSnapshot>,
  ExternalStoreProvider<TStore>,
  StoreInstanceHook<TStore>,
]

/** React bindings created for a bound default external Store instance */
export type DefaultStoreBinding<
  TStore extends ExternalStore<TSnapshot>,
  TSnapshot = ExternalStoreSnapshot<TStore>,
> = readonly [
  StoreHook<TSnapshot>,
  DefaultExternalStoreProvider<TStore>,
  StoreInstanceHook<TStore>,
]

/** Stable snapshot container owned by one Provider instance */
interface StoreContainer<TStore> extends ExternalStore<TStore> {
  /** Publish the next Store snapshot */
  publish: (snapshot: TStore) => void
}

/** One committed Provider instance available to the imperative getter */
interface StoreRegistration<TStore> {
  /** Stable snapshot container owned by the Provider */
  container: StoreContainer<TStore>
  /** Nearest matching Provider container above this instance */
  parent?: StoreContainer<TStore>
  /** Optional imperative lookup identity */
  scope?: StoreScope
}

/** 将对象标记为原子值并保留原始身份，空值直接透传 */
export function ref<T extends object | null | undefined>(value: T): T {
  if (value !== null && value !== undefined)
    markToTrack(value, false)
  return value
}

const useStoreLayoutEffect = typeof window === 'undefined'
  ? useEffect
  : useLayoutEffect

/**
 * Create a React Store with automatic tracking and explicit selector support
 */
export function createStore<TStore, TProps = Record<never, never>>(
  useModel: (props: TProps) => TStore,
  options?: StoreOptions,
): readonly [StoreHook<TStore>, StoreProvider<TProps>, StoreGetter<TStore>] {
  const StoreContext = createContext<StoreContainer<TStore> | undefined>(undefined)
  const storeName = useModel.name || 'KerrosStore'
  const tracking = options?.tracking ?? true
  const registrations: StoreRegistration<TStore>[] = []

  /** Run the model Hook and publish its committed snapshot */
  const StoreProvider: StoreProvider<TProps> = (props) => {
    const parent = useContext(StoreContext)
    const { children, ...storeProps } = props
    const model = useModel(storeProps as TProps)
    const [container] = useState(() => createStoreContainer(model))
    const scope = props.scope

    // Publish after commit so consumers never observe an uncommitted Provider render
    useStoreLayoutEffect(() => container.publish(model), [container, model])

    // Register only committed Providers and preserve mount precedence across updates
    useStoreLayoutEffect(() => {
      const registration: StoreRegistration<TStore> = { container, parent, scope }
      const descendantIndex = registrations.findIndex(candidate => (
        isStoreDescendant(candidate, container, registrations)
      ))

      if (descendantIndex < 0)
        registrations.push(registration)
      else
        registrations.splice(descendantIndex, 0, registration)

      return () => {
        const index = registrations.lastIndexOf(registration)
        if (index >= 0)
          registrations.splice(index, 1)
      }
    }, [container, parent, scope])

    return createElement(StoreContext.Provider, { value: container }, children)
  }

  StoreProvider.displayName = `${storeName}Provider`
  StoreContext.displayName = `${storeName}Context`

  /** Select Store fields through the stable Provider container */
  const useStore = (<TSelection extends object>(
    selector?: StoreSelector<TStore, TSelection>,
  ) => {
    const container = useStoreContext(StoreContext)

    return useStoreValue(container, selector, tracking)
  }) as StoreHook<TStore>

  /** Read the latest committed Store matching the optional scope */
  const getStore = ((scope?: StoreScope) => {
    for (let index = registrations.length - 1; index >= 0; index--) {
      const registration = registrations[index]!

      if (scope === undefined || Object.is(registration.scope, scope))
        return registration.container.getSnapshot()
    }

    throw new Error(
      scope === undefined
        ? 'Kerros store getter requires a mounted Provider'
        : 'Kerros store getter could not find a mounted Provider for the requested scope',
    )
  }) as StoreGetter<TStore>

  return [useStore, StoreProvider, getStore] as const
}

/** Test whether one committed Provider is nested below another container */
function isStoreDescendant<TStore>(
  registration: StoreRegistration<TStore>,
  ancestor: StoreContainer<TStore>,
  registrations: StoreRegistration<TStore>[],
): boolean {
  let parent = registration.parent

  while (parent) {
    if (parent === ancestor)
      return true

    parent = registrations.find(candidate => candidate.container === parent)?.parent
  }

  return false
}

/**
 * Bind existing external Store instances to scoped React consumers
 */
export function bindStore<
  TStore extends ExternalStore<TSnapshot>,
  TSnapshot = ExternalStoreSnapshot<TStore>,
>(
  defaultStore: TStore,
  options?: StoreOptions,
): DefaultStoreBinding<TStore, TSnapshot>
export function bindStore<
  TStore extends ExternalStore<TSnapshot>,
  TSnapshot = ExternalStoreSnapshot<TStore>,
>(
  name: string,
  defaultStore: TStore,
  options?: StoreOptions,
): DefaultStoreBinding<TStore, TSnapshot>
export function bindStore<
  TStore extends ExternalStore<TSnapshot>,
  TSnapshot = ExternalStoreSnapshot<TStore>,
>(
  options?: StoreOptions,
): StoreBinding<TStore, TSnapshot>
export function bindStore<
  TStore extends ExternalStore<TSnapshot>,
  TSnapshot = ExternalStoreSnapshot<TStore>,
>(
  name?: string,
  options?: StoreOptions,
): StoreBinding<TStore, TSnapshot>
export function bindStore<
  TStore extends ExternalStore<TSnapshot>,
  TSnapshot = ExternalStoreSnapshot<TStore>,
>(
  first?: string | TStore | StoreOptions,
  second?: TStore | StoreOptions,
  third?: StoreOptions,
): StoreBinding<TStore, TSnapshot> | DefaultStoreBinding<TStore, TSnapshot> {
  let defaultStore: TStore | undefined
  let name: string
  let options: StoreOptions | undefined

  if (typeof first === 'string') {
    name = first
    if (isExternalStore<TStore>(second)) {
      defaultStore = second
      options = third
    }
    else {
      options = second
    }
  }
  else if (isExternalStore<TStore>(first)) {
    defaultStore = first
    name = inferExternalStoreName(first)
    options = second as StoreOptions | undefined
  }
  else {
    name = 'KerrosExternalStore'
    options = first
  }

  const tracking = options?.tracking ?? true
  const StoreContext = createContext<TStore | undefined>(defaultStore)

  /** Provide one existing Store instance without copying its snapshot */
  const StoreProvider = ((props: PropsWithChildren<{ store?: TStore }>) => {
    const { children, store = defaultStore } = props

    return createElement(StoreContext.Provider, { value: store }, children)
  }) as ExternalStoreProvider<TStore>

  StoreProvider.displayName = `${name}Provider`
  StoreContext.displayName = `${name}Context`

  /** Select snapshot fields directly from the bound external Store */
  const useStore = (<TSelection extends object>(
    selector?: StoreSelector<TSnapshot, TSelection>,
  ) => {
    const store = useStoreContext(StoreContext)

    return useStoreValue(store, selector, tracking)
  }) as StoreHook<TSnapshot>

  /** Read the exact Store instance bound to the current Provider */
  const useInstance = (() => useStoreContext(StoreContext)) as StoreInstanceHook<TStore>

  return [useStore, StoreProvider, useInstance] as const
}

/**
 * Narrow an arbitrary argument to an external Store instance
 */
function isExternalStore<TStore extends ExternalStore<unknown>>(
  value: unknown,
): value is TStore {
  return typeof value === 'object'
    && value !== null
    && 'getSnapshot' in value
    && typeof value.getSnapshot === 'function'
    && 'subscribe' in value
    && typeof value.subscribe === 'function'
}

/**
 * Infer a readable DevTools display name from an external Store instance
 */
function inferExternalStoreName(store: ExternalStore<unknown>) {
  const ctorName = (store as { constructor?: { name?: string } }).constructor?.name
  if (!ctorName || ctorName === 'Object' || ctorName === 'Store')
    return 'KerrosExternalStore'
  if (ctorName.length > 5 && ctorName.endsWith('Store'))
    return ctorName.slice(0, -5)

  return ctorName
}

/**
 * Create the stable external-store container for one Provider instance
 */
function createStoreContainer<TStore>(
  initialSnapshot: TStore,
): StoreContainer<TStore> {
  let snapshot = initialSnapshot
  const listeners = new Set<() => void>()

  return {
    getSnapshot: () => snapshot,
    publish: nextSnapshot => {
      if (Object.is(snapshot, nextSnapshot))
        return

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

/**
 * Read the Store bound to the current Provider
 */
function useStoreContext<TStore>(
  context: Context<TStore | undefined>,
): TStore {
  const store = useContext(context)

  if (!store) {
    throw new Error(
      'Kerros store hook must be used within its matching Provider',
    )
  }

  return store
}
