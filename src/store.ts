import type { ExternalStore } from './index'
import { shallowEqual } from './tracking'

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

type StoreConstructorArgs<TState extends object> = Record<never, never> extends TState
  ? [initialState?: TState]
  : [initialState: TState]

/**
 * Optional base class for imperative external Stores consumed through bindStore
 */
export abstract class Store<
  TState extends object = Record<never, never>,
> implements ExternalStore<Readonly<TState>> {
  readonly #listeners = new Set<() => void>()
  #snapshot: StoreSnapshot<this, TState> | undefined
  #state: Readonly<TState>

  public constructor(...args: StoreConstructorArgs<TState>) {
    this.#state = Object.assign({}, args[0]) as Readonly<TState>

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

  /** Shallow-merge the next state patch and notify subscribers when fields change */
  protected setState(patch: StoreStatePatch<TState>): void {
    const resolved = typeof patch === 'function'
      ? patch(this.#state)
      : patch
    const nextState = Object.assign({}, this.#state, resolved) as Readonly<TState>

    if (shallowEqual(this.#state, nextState))
      return

    this.#state = nextState
    this.#snapshot = undefined

    for (const listener of this.#listeners)
      listener()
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
