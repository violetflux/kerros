import type { ExternalStore } from './index'
import type { ResolvedFieldStorage, StorePersistFieldRule } from './storage'
import { readPersistedField, resolveFieldStorage, writePersistedField } from './storage'
import { shallowEqual } from './tracking'

/** Field-level one-way external source rule */
export interface StoreSourceFieldRule<TValue> {
  /** External store whose snapshot drives this field */
  source: ExternalStore<TValue>
}

/** Declarative rule binding one Store state field to persistence storage or an external source */
export type StoreFieldRule<
  TState extends object,
  K extends keyof TState = keyof TState,
> = {
  [P in K]-?:
    | ({
      /** Target property key in Store state */
      key: P
      source?: never
    } & StorePersistFieldRule<TState[P]>)
    | ({
      /** Target property key in Store state */
      key: P
      storage?: never
    } & StoreSourceFieldRule<TState[P]>)
}[K]

/** Public members merged into a Store class snapshot */
export type StoreSnapshot<
  TStore,
  TState extends object = Record<never, never>,
> = Readonly<TState> & {
  [K in keyof TStore as Exclude<
    K,
    keyof ExternalStore<unknown> | keyof TState | `_${string}`
  >]: TStore[K]
}

/** Partial state patch or updater accepted by Store.setState */
export type StoreStatePatch<TState extends object> =
  | Partial<TState>
  | ((previous: Readonly<TState>) => Partial<TState>)

/** Options controlling selector-based imperative Store subscriptions */
export interface StoreSubscribeOptions<TSelection> {
  /** Custom equality comparator used to skip unchanged selections (defaults to `Object.is`) */
  equalityFn?: (previous: TSelection, next: TSelection) => boolean
  /** Invoke `listener(current, undefined)` synchronously upon subscribing (defaults to `false`) */
  immediate?: boolean
}

/** Constructor tuple for pure in-memory Store initialization */
export type StoreConstructorArgs<TState extends object> = Record<never, never> extends TState
  ? [initialState?: TState]
  : [initialState: TState]

interface BoundPersistRule<TState extends object, K extends keyof TState = keyof TState> {
  key: K
  lastRaw: string | null
  resolved: ResolvedFieldStorage
  rule: StorePersistFieldRule<TState[K]>
}

/** Read raw storage text without throwing so lastRaw tracking stays safe across drivers */
function safeReadRaw<TState extends object>(bound: BoundPersistRule<TState>): {
  ok: boolean
  raw: string | null
} {
  try {
    return {
      ok: true,
      raw: bound.resolved.driver.getItem(bound.resolved.key),
    }
  }
  catch {
    return { ok: false, raw: null }
  }
}

/**
 * Optional base class for imperative external Stores consumed through bindStore
 */
export abstract class Store<
  TState extends object = Record<never, never>,
> implements ExternalStore<Readonly<TState>> {
  readonly #listeners = new Set<() => void>()
  readonly #persistRules = new Map<keyof TState, BoundPersistRule<TState>>()
  readonly #sourceRules = new Map<keyof TState, ExternalStore<unknown>>()
  readonly #cleanups: Array<() => void> = []
  readonly #initialState: Readonly<TState>
  #creatingSnapshot = false
  #snapshot: StoreSnapshot<this, TState> | undefined
  #state: Readonly<TState>

  public constructor(...args: StoreConstructorArgs<TState>)
  public constructor(rules: readonly StoreFieldRule<TState>[])
  public constructor(initialState: TState, rules: readonly StoreFieldRule<TState>[])
  public constructor(
    arg0?: TState | readonly StoreFieldRule<TState>[],
    arg1?: readonly StoreFieldRule<TState>[],
  ) {
    const hasInitialObject = arg0 !== undefined && !Array.isArray(arg0)
    const baseInitial: Record<string, unknown> = hasInitialObject
      ? { ...(arg0 as Record<string, unknown>) }
      : {}
    const rules = (
      Array.isArray(arg0) ? arg0 : arg1 ?? []
    ) as readonly StoreFieldRule<TState>[]

    for (const item of rules) {
      if (
        'storage' in item
        && item.storage !== undefined
        && 'initialValue' in item
        && item.initialValue !== undefined
      ) {
        baseInitial[String(item.key)] = item.initialValue
      }
    }

    this.#initialState = Object.freeze({ ...baseInitial }) as Readonly<TState>

    const hydratedState: Record<string, unknown> = { ...baseInitial }

    for (const item of rules) {
      const fieldKey = item.key
      const propName = String(fieldKey)

      if ('source' in item && item.source !== undefined) {
        const source = item.source
        this.#sourceRules.set(fieldKey, source)
        hydratedState[propName] = source.getSnapshot()
        continue
      }

      if ('storage' in item && item.storage !== undefined) {
        const resolved = resolveFieldStorage(item.storage)
        const fallback = baseInitial[propName] as TState[typeof fieldKey]
        const bound: BoundPersistRule<TState> = {
          key: fieldKey,
          lastRaw: null,
          resolved,
          rule: item,
        }
        const { found, value } = readPersistedField(resolved, item, fallback)
        bound.lastRaw = safeReadRaw(bound).raw
        this.#persistRules.set(fieldKey, bound)

        if (found)
          hydratedState[propName] = value
      }
    }

    this.#state = hydratedState as Readonly<TState>

    // Bind public prototype methods once so they keep `this` when destructured from the instance
    for (const [key, descriptor] of this.#publicMembers()) {
      if (typeof descriptor.value === 'function')
        Object.defineProperty(this, key, { value: descriptor.value.bind(this), writable: true, configurable: true })
    }
  }

  /** Read the current immutable Store state inside subclasses */
  protected get state(): Readonly<TState> {
    if (this.#listeners.size === 0 && !this.#creatingSnapshot)
      this.#syncPassiveExternal()

    return this.#state
  }

  /** Shallow-merge the next state patch, persist changed managed fields, and notify subscribers */
  protected setState(patch: StoreStatePatch<TState>): void {
    const resolved = typeof patch === 'function'
      ? patch(this.#state)
      : patch
    const nextState = Object.assign({}, this.#state, resolved) as Readonly<TState>

    if (shallowEqual(this.#state, nextState))
      return

    const prevState = this.#state
    this.#state = nextState
    this.#snapshot = undefined

    for (const [fieldKey, bound] of this.#persistRules) {
      if (!Object.is(prevState[fieldKey], nextState[fieldKey])) {
        writePersistedField(bound.resolved, bound.rule, nextState[fieldKey])
        bound.lastRaw = safeReadRaw(bound).raw
      }
    }

    this.#notify()
  }

  /** Restore all fields (or selected keys) to initial values and remove persisted storage entries */
  protected resetState(keys?: readonly (keyof TState)[]): void {
    let nextRecord: Record<string, unknown>

    if (!keys) {
      nextRecord = { ...(this.#initialState as Record<string, unknown>) }
      for (const [fieldKey, source] of this.#sourceRules)
        nextRecord[String(fieldKey)] = source.getSnapshot()

      for (const bound of this.#persistRules.values()) {
        try {
          bound.resolved.driver.removeItem(bound.resolved.key)
        }
        catch (error) {
          bound.rule.onError?.(error)
        }
        bound.lastRaw = safeReadRaw(bound).raw
      }
    }
    else {
      nextRecord = { ...(this.#state as Record<string, unknown>) }
      const initialRecord = this.#initialState as Record<string, unknown>
      for (const fieldKey of keys) {
        const propName = String(fieldKey)
        const source = this.#sourceRules.get(fieldKey)
        if (source) {
          nextRecord[propName] = source.getSnapshot()
          continue
        }

        if (Object.prototype.hasOwnProperty.call(initialRecord, propName))
          nextRecord[propName] = initialRecord[propName]
        else
          delete nextRecord[propName]

        const bound = this.#persistRules.get(fieldKey)
        if (bound) {
          try {
            bound.resolved.driver.removeItem(bound.resolved.key)
          }
          catch (error) {
            bound.rule.onError?.(error)
          }
          bound.lastRaw = safeReadRaw(bound).raw
        }
      }
    }

    const nextState = nextRecord as Readonly<TState>
    if (shallowEqual(this.#state, nextState))
      return

    this.#state = nextState
    this.#snapshot = undefined
    this.#notify()
  }

  /** Read the cached plain-object snapshot combining state, public getters, and public methods */
  public getSnapshot(): StoreSnapshot<this, TState> {
    if (this.#listeners.size === 0 && !this.#creatingSnapshot)
      this.#syncPassiveExternal()

    if (this.#snapshot === undefined) {
      this.#creatingSnapshot = true
      try {
        this.#snapshot = this.#createSnapshot()
      }
      finally {
        this.#creatingSnapshot = false
      }
    }

    return this.#snapshot
  }

  /** Subscribe to Store state transitions, lazily attaching external rule listeners while observed */
  public subscribe(listener: () => void): () => void
  /** Subscribe to a selected slice of the Store snapshot, firing only when the selection changes */
  public subscribe<TSelection>(
    selector: (snapshot: StoreSnapshot<this, TState>) => TSelection,
    listener: (next: TSelection, previous: TSelection) => void,
    options?: StoreSubscribeOptions<TSelection> & { immediate?: false },
  ): () => void
  /** Subscribe to a selected slice and invoke the listener immediately with `previous = undefined` */
  public subscribe<TSelection>(
    selector: (snapshot: StoreSnapshot<this, TState>) => TSelection,
    listener: (next: TSelection, previous: TSelection | undefined) => void,
    options: StoreSubscribeOptions<TSelection> & { immediate: true },
  ): () => void
  public subscribe<TSelection>(
    selectorOrListener: (() => void) | ((snapshot: StoreSnapshot<this, TState>) => TSelection),
    listener?: (next: TSelection, previous: TSelection | undefined) => void,
    options?: StoreSubscribeOptions<TSelection>,
  ): () => void {
    if (!listener)
      return this.#addRawListener(selectorOrListener as () => void)

    const selector = selectorOrListener as (snapshot: StoreSnapshot<this, TState>) => TSelection
    const isEqual = options?.equalityFn ?? Object.is
    let active = true
    let initialized = false
    let currentSelection!: TSelection

    const unsubscribe = this.#addRawListener(() => {
      if (!active || !initialized)
        return

      const nextSelection = selector(this.getSnapshot())
      if (isEqual(currentSelection, nextSelection))
        return

      const previousSelection = currentSelection
      currentSelection = nextSelection
      listener(nextSelection, previousSelection)
    })

    currentSelection = selector(this.getSnapshot())
    initialized = true

    if (options?.immediate)
      listener(currentSelection, undefined)

    return () => {
      active = false
      unsubscribe()
    }
  }

  /** Register a raw transition listener and manage external subscription ref-counting */
  #addRawListener(listener: () => void): () => void {
    if (this.#listeners.size === 0) {
      this.#syncPassiveExternal()
      this.#attachExternalSubscriptions()
    }

    this.#listeners.add(listener)

    return () => {
      this.#listeners.delete(listener)
      if (this.#listeners.size === 0)
        this.#detachExternalSubscriptions()
    }
  }

  /** Attach external source and cross-tab storage listeners when subscriber count transitions 0 -> 1 */
  #attachExternalSubscriptions(): void {
    for (const [fieldKey, source] of this.#sourceRules) {
      const unsubscribe = source.subscribe(() => {
        this.#applyFieldValue(fieldKey, source.getSnapshot() as TState[typeof fieldKey])
      })
      this.#cleanups.push(unsubscribe)
    }

    for (const [fieldKey, bound] of this.#persistRules) {
      if (bound.rule.sync !== false && bound.resolved.driver.subscribe) {
        const propName = String(fieldKey)
        const unsubscribe = bound.resolved.driver.subscribe(bound.resolved.key, () => {
          const nextFallback = this.#initialState[fieldKey]
          const next = readPersistedField(bound.resolved, bound.rule, nextFallback)
          bound.lastRaw = safeReadRaw(bound).raw
          const shouldDelete = !next.found
            && !Object.prototype.hasOwnProperty.call(this.#initialState, propName)
          this.#applyFieldValue(fieldKey, next.value, shouldDelete)
        })
        this.#cleanups.push(unsubscribe)
      }
    }
  }

  /** Detach external source and cross-tab storage listeners when subscriber count drops 1 -> 0 */
  #detachExternalSubscriptions(): void {
    while (this.#cleanups.length > 0) {
      const cleanup = this.#cleanups.pop()
      cleanup?.()
    }
  }

  /** Reconcile external sources and cross-tab storage lazily during passive reads with zero subscribers */
  #syncPassiveExternal(): void {
    for (const [fieldKey, source] of this.#sourceRules)
      this.#applyFieldValue(fieldKey, source.getSnapshot() as TState[typeof fieldKey], false, false)

    for (const [fieldKey, bound] of this.#persistRules) {
      if (bound.rule.sync === false || !bound.resolved.driver.subscribe)
        continue

      const current = safeReadRaw(bound)
      if (!current.ok || current.raw === bound.lastRaw)
        continue

      const propName = String(fieldKey)
      const nextFallback = this.#initialState[fieldKey]
      const next = readPersistedField(bound.resolved, bound.rule, nextFallback)
      bound.lastRaw = safeReadRaw(bound).raw
      const shouldDelete = !next.found
        && !Object.prototype.hasOwnProperty.call(this.#initialState, propName)
      this.#applyFieldValue(fieldKey, next.value, shouldDelete, false)
    }
  }

  /** Apply external source or cross-tab storage updates silently without writing back to storage */
  #applyFieldValue<K extends keyof TState>(
    fieldKey: K,
    nextValue: TState[K],
    deleteKey = false,
    notify = true,
  ): void {
    const propName = String(fieldKey)
    const currentRecord = this.#state as Record<string, unknown>
    const hasProp = Object.prototype.hasOwnProperty.call(currentRecord, propName)

    if (deleteKey) {
      if (!hasProp)
        return
      const nextRecord = { ...currentRecord }
      delete nextRecord[propName]
      this.#state = nextRecord as Readonly<TState>
    }
    else {
      if (hasProp && Object.is(currentRecord[propName], nextValue))
        return
      this.#state = Object.assign({}, this.#state, { [fieldKey]: nextValue }) as Readonly<TState>
    }

    this.#snapshot = undefined
    if (notify)
      this.#notify()
  }

  /** Notify active subscribers from a stable iteration snapshot */
  #notify(): void {
    for (const listener of [...this.#listeners]) {
      if (this.#listeners.has(listener))
        listener()
    }
  }

  /** Collect public subclass members once, nearest override first, skipping private and base members */
  #publicMembers(): [string, PropertyDescriptor][] {
    const members: [string, PropertyDescriptor][] = []
    const seen = new Set<string>()
    let prototype = Object.getPrototypeOf(this) as object | null

    while (prototype && prototype !== Store.prototype && prototype !== Object.prototype) {
      const descriptors = Object.getOwnPropertyDescriptors(prototype)

      for (const [key, descriptor] of Object.entries(descriptors)) {
        if (key === 'constructor' || key.startsWith('_') || seen.has(key))
          continue

        seen.add(key)
        members.push([key, descriptor])
      }

      prototype = Object.getPrototypeOf(prototype) as object | null
    }

    return members
  }

  /** Materialize a plain-object snapshot so property access tracking works across getters and state */
  #createSnapshot(): StoreSnapshot<this, TState> {
    const snapshot: Record<string, unknown> = {}

    for (const [key, descriptor] of this.#publicMembers()) {
      if (descriptor.get)
        snapshot[key] = Reflect.get(this, key)
      // Rebinding per snapshot gives methods a fresh identity so tracked consumers re-run after state changes
      else if (typeof descriptor.value === 'function')
        snapshot[key] = (descriptor.value as (...args: unknown[]) => unknown).bind(this)
    }

    for (const key of Object.keys(this)) {
      if (key.startsWith('_'))
        continue

      snapshot[key] = (this as Record<string, unknown>)[key]
    }

    Object.assign(snapshot, this.#state)

    return snapshot as StoreSnapshot<this, TState>
  }
}
