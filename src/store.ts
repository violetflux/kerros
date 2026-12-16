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

/** Constructor tuple for pure in-memory Store initialization */
export type StoreConstructorArgs<TState extends object> = Record<never, never> extends TState
  ? [initialState?: TState]
  : [initialState: TState]

interface BoundPersistRule<TState extends object, K extends keyof TState = keyof TState> {
  key: K
  resolved: ResolvedFieldStorage
  rule: StorePersistFieldRule<TState[K]>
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
        const unsubscribe = source.subscribe(() => {
          this.#applyFieldValue(fieldKey, source.getSnapshot())
        })
        this.#cleanups.push(unsubscribe)
        continue
      }

      if ('storage' in item && item.storage !== undefined) {
        const resolved = resolveFieldStorage(item.storage)
        const fallback = baseInitial[propName] as TState[typeof fieldKey]
        const bound: BoundPersistRule<TState> = {
          key: fieldKey,
          resolved,
          rule: item,
        }
        this.#persistRules.set(fieldKey, bound)

        const { found, value } = readPersistedField(resolved, item, fallback)
        if (found)
          hydratedState[propName] = value

        if (item.sync !== false && resolved.driver.subscribe) {
          const unsubscribe = resolved.driver.subscribe(resolved.key, () => {
            const nextFallback = this.#initialState[fieldKey]
            const next = readPersistedField(resolved, item, nextFallback)
            const shouldDelete = !next.found
              && !Object.prototype.hasOwnProperty.call(this.#initialState, propName)
            this.#applyFieldValue(fieldKey, next.value, shouldDelete)
          })
          this.#cleanups.push(unsubscribe)
        }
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
      if (!Object.is(prevState[fieldKey], nextState[fieldKey]))
        writePersistedField(bound.resolved, bound.rule, nextState[fieldKey])
    }

    this.#notify()
  }

  /** Restore all fields (or selected keys) to initial values and remove persisted storage entries */
  protected resetStore(keys?: readonly (keyof TState)[]): void {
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

  /** Release external source and cross-tab storage subscriptions attached by field rules */
  protected disposeStore(): void {
    while (this.#cleanups.length > 0) {
      const cleanup = this.#cleanups.pop()
      cleanup?.()
    }
  }

  /** Read the cached plain-object snapshot combining state, public getters, and public methods */
  public getSnapshot(): StoreSnapshot<this, TState> {
    if (this.#snapshot === undefined)
      this.#snapshot = this.#createSnapshot()

    return this.#snapshot
  }

  /** Subscribe to Store state transitions */
  public subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)

    return () => {
      this.#listeners.delete(listener)
    }
  }

  /** Apply external source or cross-tab storage updates silently without writing back to storage */
  #applyFieldValue<K extends keyof TState>(
    fieldKey: K,
    nextValue: TState[K],
    deleteKey = false,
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
    this.#notify()
  }

  /** Notify all active subscribers */
  #notify(): void {
    for (const listener of this.#listeners)
      listener()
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
