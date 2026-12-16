/** Built-in synchronous Web Storage targets */
export type PersistStorageType = 'local' | 'session'

/** Extensible synchronous key-value storage driver */
export interface PersistStorage {
  /** Read raw serialized string or null when absent */
  getItem: (key: string) => string | null
  /** Persist serialized string */
  setItem: (key: string, value: string) => void
  /** Delete stored entry */
  removeItem: (key: string) => void
  /** Optional external mutation listener (for example cross-tab StorageEvent) */
  subscribe?: (key: string, listener: () => void) => () => void
}

/** Field storage target: either a localStorage key or an explicit store + key descriptor */
export type StoreFieldStorage =
  | string
  | {
    /** Storage medium, defaults to 'local' */
    store?: PersistStorageType | PersistStorage
    /** Key inside the target storage */
    key: string
  }

/** Field-level synchronous persistence rule */
export interface StorePersistFieldRule<TValue> {
  /** Storage key or medium + key descriptor */
  storage: StoreFieldStorage
  /** Fallback value when absent, expired, or invalidated */
  initialValue?: TValue
  /** Listen to external storage events when supported by the driver (defaults to true) */
  sync?: boolean
  /** Fixed lifetime in milliseconds */
  ttl?: number
  /** Dynamic expiration timestamp derived from the current non-nullish value */
  expiresAt?: (value: NonNullable<TValue>) => Date | number | undefined
  /** Schema version tag (defaults to 0) */
  version?: number
  /** Upgrade payload when persisted version differs from rule.version */
  migrate?: (persisted: unknown, oldVersion: number) => TValue | undefined
  /** Transform value before JSON serialization */
  serialize?: (value: TValue) => unknown
  /** Validate or transform parsed payload; returning undefined clears stale data */
  deserialize?: (raw: unknown) => TValue | undefined
  /** Error observer for storage I/O or serialization failures */
  onError?: (error: unknown) => void
}

/** Envelope persisted to storage so metadata never collides with plain user objects */
interface PersistEnvelope {
  __k: 1
  v: number
  s: unknown
  e?: number
}

/** Tagged representation preserving built-in Date, Map, and Set values through JSON */
interface TaggedValue {
  __t: 'Date' | 'Map' | 'Set'
  v: unknown
}

/** Normalized driver and storage key pair */
export interface ResolvedFieldStorage {
  driver: PersistStorage
  key: string
}

/** Check whether an unknown parsed JSON node is a Kerros tagged built-in instance */
function isTaggedValue(value: unknown): value is TaggedValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false

  const keys = Object.keys(value)
  if (keys.length !== 2 || !keys.includes('__t') || !keys.includes('v'))
    return false

  const tag = (value as TaggedValue).__t
  return tag === 'Date' || tag === 'Map' || tag === 'Set'
}

/** Check whether a parsed JSON root matches the Kerros persistence envelope */
function isPersistEnvelope(value: unknown): value is PersistEnvelope {
  if (typeof value !== 'object' || value === null)
    return false

  const candidate = value as Partial<PersistEnvelope>
  return candidate.__k === 1 && typeof candidate.v === 'number' && 's' in candidate
}

/** Preserve Date, Map, and Set values before Date.prototype.toJSON flattens them */
function jsonReplacer(this: Record<string, unknown>, key: string, value: unknown): unknown {
  const raw = this[key]
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime())
      ? null
      : { __t: 'Date', v: raw.toISOString() } satisfies TaggedValue
  }
  if (raw instanceof Set)
    return { __t: 'Set', v: [...raw] } satisfies TaggedValue
  if (raw instanceof Map)
    return { __t: 'Map', v: [...raw.entries()] } satisfies TaggedValue

  return value
}

/** Revive tagged Date, Map, and Set payloads during JSON.parse */
function jsonReviver(_key: string, value: unknown): unknown {
  if (!isTaggedValue(value))
    return value

  if (value.__t === 'Date' && typeof value.v === 'string')
    return new Date(value.v)
  if (value.__t === 'Set' && Array.isArray(value.v))
    return new Set(value.v)
  if (value.__t === 'Map' && Array.isArray(value.v))
    return new Map(value.v as [unknown, unknown][])

  return value
}

/** Create a SSR-safe browser Web Storage driver */
function createWebStorage(kind: PersistStorageType): PersistStorage {
  const getTarget = (): Storage | undefined => {
    if (typeof window === 'undefined')
      return undefined

    try {
      return kind === 'local' ? window.localStorage : window.sessionStorage
    }
    catch {
      return undefined
    }
  }

  return {
    getItem: key => getTarget()?.getItem(key) ?? null,
    setItem: (key, value) => {
      getTarget()?.setItem(key, value)
    },
    removeItem: (key) => {
      getTarget()?.removeItem(key)
    },
    ...(kind === 'local'
      ? {
          subscribe: (key: string, listener: () => void) => {
            if (typeof window === 'undefined')
              return () => {}

            const handleStorage = (event: StorageEvent) => {
              const target = getTarget()
              if (!target || event.storageArea !== target)
                return
              if (event.key === key || event.key === null)
                listener()
            }

            window.addEventListener('storage', handleStorage)
            return () => window.removeEventListener('storage', handleStorage)
          },
        }
      : {}),
  }
}

const BUILTIN_STORAGES: Record<PersistStorageType, PersistStorage> = {
  local: createWebStorage('local'),
  session: createWebStorage('session'),
}

/** Normalize string shorthand or storage descriptor into a driver and key */
export function resolveFieldStorage(storage: StoreFieldStorage): ResolvedFieldStorage {
  if (typeof storage === 'string') {
    return {
      driver: BUILTIN_STORAGES.local,
      key: storage,
    }
  }

  const store = storage.store ?? 'local'
  return {
    driver: typeof store === 'string' ? BUILTIN_STORAGES[store] : store,
    key: storage.key,
  }
}

/** Compute effective expiration timestamp in milliseconds for a value write */
export function resolveExpireTime<TValue>(
  rule: StorePersistFieldRule<TValue>,
  value: TValue,
): number | undefined {
  let expireAtMs: number | undefined

  if (rule.ttl !== undefined && rule.ttl > 0)
    expireAtMs = Date.now() + rule.ttl

  if (rule.expiresAt && value !== undefined && value !== null) {
    const dynamic = rule.expiresAt(value as NonNullable<TValue>)
    const dynamicMs = dynamic instanceof Date ? dynamic.getTime() : dynamic
    if (typeof dynamicMs === 'number' && !Number.isNaN(dynamicMs))
      expireAtMs = expireAtMs === undefined ? dynamicMs : Math.min(expireAtMs, dynamicMs)
  }

  return expireAtMs
}

/** Read, validate expiration/version, and deserialize a persisted field */
export function readPersistedField<TValue>(
  resolved: ResolvedFieldStorage,
  rule: StorePersistFieldRule<TValue>,
  fallback: TValue,
): { found: boolean, value: TValue } {
  let rawText: string | null
  try {
    rawText = resolved.driver.getItem(resolved.key)
  }
  catch (error) {
    rule.onError?.(error)
    return { found: false, value: fallback }
  }

  if (rawText === null)
    return { found: false, value: fallback }

  const clearInvalid = () => {
    try {
      resolved.driver.removeItem(resolved.key)
    }
    catch (error) {
      rule.onError?.(error)
    }
  }

  try {
    const parsed: unknown = JSON.parse(rawText, jsonReviver)
    if (!isPersistEnvelope(parsed)) {
      clearInvalid()
      return { found: false, value: fallback }
    }

    if (parsed.e !== undefined && Date.now() >= parsed.e) {
      clearInvalid()
      return { found: false, value: fallback }
    }

    const targetVersion = rule.version ?? 0
    const payload = parsed.s
    if (parsed.v !== targetVersion) {
      if (!rule.migrate) {
        clearInvalid()
        return { found: false, value: fallback }
      }
      const migrated = rule.migrate(payload, parsed.v)
      if (migrated === undefined) {
        clearInvalid()
        return { found: false, value: fallback }
      }
      return { found: true, value: migrated }
    }

    if (rule.deserialize) {
      const deserialized = rule.deserialize(payload)
      if (deserialized === undefined) {
        clearInvalid()
        return { found: false, value: fallback }
      }
      return { found: true, value: deserialized }
    }

    return { found: true, value: payload as TValue }
  }
  catch (error) {
    rule.onError?.(error)
    clearInvalid()
    return { found: false, value: fallback }
  }
}

/** Serialize and write a persisted field, removing the entry when undefined or expired */
export function writePersistedField<TValue>(
  resolved: ResolvedFieldStorage,
  rule: StorePersistFieldRule<TValue>,
  value: TValue,
): void {
  try {
    if (value === undefined) {
      resolved.driver.removeItem(resolved.key)
      return
    }

    const serialized = rule.serialize ? rule.serialize(value) : value
    if (serialized === undefined) {
      resolved.driver.removeItem(resolved.key)
      return
    }

    const expireAtMs = resolveExpireTime(rule, value)
    if (expireAtMs !== undefined && Date.now() >= expireAtMs) {
      resolved.driver.removeItem(resolved.key)
      return
    }

    const envelope: PersistEnvelope = {
      __k: 1,
      v: rule.version ?? 0,
      s: serialized,
      ...(expireAtMs !== undefined ? { e: expireAtMs } : {}),
    }

    resolved.driver.setItem(resolved.key, JSON.stringify(envelope, jsonReplacer))
  }
  catch (error) {
    rule.onError?.(error)
  }
}
