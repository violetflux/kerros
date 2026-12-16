import type { ExternalStore } from './index'

/** Structural query cache key compatible with TanStack Query */
export type StoreQueryKey = readonly unknown[]

/** Structural queryOptions object carrying queryKey and optional queryFn for data inference */
export interface QueryOptionsLike<TData = unknown> {
  /** Cache key identifying the query */
  readonly queryKey: StoreQueryKey
  /** Optional query function signature used only to infer TData */
  readonly queryFn?: (...args: never[]) => TData | Promise<TData>
}

/** Structural QueryClient interface avoiding a hard runtime dependency on @tanstack/query-core */
export interface QueryClientLike {
  /** Read current cached data for a query key */
  getQueryData: <TData = unknown>(queryKey: StoreQueryKey) => TData | undefined
  /** Access the observable query cache */
  getQueryCache: () => {
    /** Subscribe to query cache updates */
    subscribe: (listener: () => void) => () => void
  }
}

/**
 * Wrap a TanStack Query cache entry as a read-only ExternalStore source for Store field rules
 */
export function fromQuery<TData = unknown>(
  client: QueryClientLike,
  query: StoreQueryKey | QueryOptionsLike<TData>,
): ExternalStore<TData | undefined> {
  const queryKey = Array.isArray(query)
    ? query
    : (query as QueryOptionsLike<TData>).queryKey

  return {
    getSnapshot: () => client.getQueryData<TData>(queryKey),
    subscribe: listener => client.getQueryCache().subscribe(listener),
  }
}
