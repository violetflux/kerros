# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

## Unreleased

## 0.6.2

- Add selector-based imperative `Store.subscribe(selector, (next, previous) => void, { equalityFn?, immediate? })` overloads on `Store<TState>` with safe reentrant notifications, and export `shallowEqual` and `StoreSubscribeOptions`
- Release the ESLint plugin at 0.6.2 alongside the runtime. Its rules are unchanged.

## 0.6.1

- Rename `Store.resetStore(keys?)` to `Store.resetState(keys?)` to align with `this.state` and `this.setState(...)`
- Automatically attach and detach external `storage` and `source` listeners by active subscriber ref-count (reconciling passive reads lazily when unsubscribed) and remove `Store.disposeStore()`
- Release the ESLint plugin at 0.6.1 alongside the runtime. Its rules are unchanged.

## 0.6.0

- Support declarative field-level rules in `Store<TState>` (`super(rules)` and `super(initialState, rules)`) for synchronous `localStorage` / `sessionStorage` / custom `PersistStorage` persistence (`Date`, `Map`, and `Set` JSON preservation, `ttl` & `expiresAt`, `version` & `migrate`, cross-tab `storage` synchronization) alongside `this.resetStore(keys?)` and `this.disposeStore()`
- Add one-way external `source` field bindings on `Store<TState>` and export a zero-dependency `fromQuery(client, query)` helper for syncing TanStack Query cache entries into external Stores
- Release the ESLint plugin at 0.6.0 alongside the runtime. Its rules are unchanged.

## 0.5.0

- Add an optional Vite 8 plugin at `@violetflux/kerros/vite`. Register `kerros()` once alongside `react()` in `vite.config.ts` to enable client hot updates without changing Store declarations.
- Keep `createStore` and `bindStore` consumers connected to mounted Providers across updates, including scoped getter lookups.
- Refresh named model Hooks in the same module through React Fast Refresh. Compatible edits preserve local state. Changing the Hook signature can remount the Provider and reset state.
- Skip the transform during SSR and production builds.
- Release the ESLint plugin at 0.5.0 alongside the runtime. Its rules are unchanged.

## 0.4.3

- Bind public prototype methods of `Store<TState>` subclasses in the constructor so they can be destructured from the raw instance outside React (router guards, HTTP clients); `_`-prefixed methods and getters are unaffected
- Keep snapshot methods rebound per snapshot so tracked consumers still re-run after state changes
- Publish the runtime and ESLint plugin together as 0.4.3

## 0.4.2

- Use key remapping in `StoreSnapshot<TStore, TState>` so destructured `Store` getters and methods preserve Go-to-Definition targets and JSDoc comments
- Define `StoreHook`, `StoreGetter`, and `StoreInstanceHook` with function type intersections so Hook calls resolve directly to the user declaration without surfacing internal call-signature definitions
- Add TypeScript LanguageService regression coverage and publish the runtime and ESLint plugin together as 0.4.2

## 0.4.1

- Remove the default-instance `bindStore(defaultStore)` overloads so every bound Store Hook continues to require an explicit `<Provider store={...}>` boundary
- Keep the optional `Store<TState>` base class and prototype `this`-preservation on `ExternalStore` methods
- Publish the runtime and ESLint plugin together as 0.4.1

## 0.4.0

- Add an optional `Store<TState>` base class with read-only `state`, shallow-merged `setState()`, and lazy plain-object snapshots combining state, public getters, and public methods
- Support passing a default external Store instance directly to `bindStore(defaultStore)` with optional Provider overrides for tests and SSR
- Preserve the `this` receiver on prototype `getSnapshot()` and `subscribe()` methods of custom `ExternalStore` classes
- Add regression tests and update the Advanced documentation, READMEs, and Kerros Skill
- Publish the runtime and ESLint plugin together as 0.4.0; plugin rules remain compatible without changes

## 0.3.5

- Let `ref()` accept `null` and `undefined` directly while preserving the exact input type
- Keep optional objects atomic by reference across empty values and object replacements
- Add nullable-value regression tests and update the API documentation, READMEs, and Kerros Skill
- Publish the runtime and ESLint plugin together as 0.3.5; plugin rules are unchanged

## 0.3.4

- Replace the type-aware ESLint suite with six file-local syntax rules in one lightweight `recommended` preset
- Remove TypeScript Project Service, cross-file inference, deep semantic rules, and the whole-Program Store dependency graph

## 0.3.3

- Let `no-broad-store-access` allow intentional complete Store adapters inside `createStore` models, with `includeStoreModels` available for stricter projects

## 0.3.2

- Let `no-broad-store-access` allow broad operations on nested object fields by default, with `includeObjectFields` available for stricter projects

## 0.3.1

- Bound ESLint call-path memory by streaming path-sensitive contexts instead of retaining every path
- Reuse call-graph indexes and stop analysis as soon as a matching path is found
- Add high-branching regression coverage for Store mutation and render snapshot analysis

## 0.3.0

- Add a third `createStore` getter for imperative access to the latest committed Provider outside React
- Support optional `string | number | symbol` Provider scopes with exact matching, shadowing, and unmount fallback
- Preserve Provider isolation, Strict Mode cleanup, SSR boundaries, and the existing two-item destructuring pattern
- Extend the ESLint naming rule, seven-language documentation, README set, and Kerros Skill for the new getter

## 0.2.4

- Keep React 17/18 elements, React 19 transitional elements, and portals as exact atomic values during automatic tracking
- Let standard `useRef` and `createRef` containers pass directly through Store snapshots across React 17, 18, and 19
- Add `ref()` as an explicit exact-identity escape hatch for Proxy-intolerant third-party objects
- Move the adapted access-tracking core in-tree so React atomic detection stays lazy without scanning complete snapshots
- Document atomic mutation, delayed-read, broad-subscription, and strict-identity boundaries across the website, READMEs, and Kerros Skill

## 0.2.3

- Treat selector-free Hook results consistently as read-only tracked render snapshots in documentation
- Remove the over-restrictive `require-immediate-store-access` ESLint rule and track broad reads through local snapshot aliases

## 0.2.2

- Reduce selector-free tracking overhead by reusing committed proxy caches and dependency paths across unchanged renders
- Fix every localized homepage to show selector-free automatic tracking in its primary example and positioning copy
- Extend the documentation guard to cover the custom homepage theme
- Support TypeScript 6.0 in the ESLint plugin and verify TypeScript 5.9/6.0 compatibility in CI

## 0.2.1

- Make the Kerros Skill and all localized primary documentation teach selector-free automatic tracking as the default
- Add a documentation guard that prevents primary examples from regressing to mandatory selectors

## 0.2.0

- Make selector-free Store Hooks use committed-render property tracking by default for `createStore` and `bindStore`
- Keep explicit object selectors with top-level shallow equality for derived values and measured hot spots
- Add `{ tracking: false }` for whole-Store top-level shallow comparison, with `Object.is` for primitive snapshots and reference semantics for collections and class instances
- Add `@violetflux/eslint-plugin-kerros` with 17 type-aware rules, strict `recommendedTypeChecked`, and the lower-cost `fastTypeChecked` profile
- Add large runtime and ESLint pressure benchmarks, including real `createStore` and `bindStore` runs
- Publish the runtime and ESLint plugin as synchronized `0.2.0` packages, with ordered Trusted Publisher release checks

## 0.1.9

- Republish the `0.1.8` feature set through the Trusted Publisher workflow with npm provenance

## 0.1.8

- Add the advanced `bindStore` integration for direct selector subscriptions to existing headless external Stores
- Expose an optional instance Hook for nested imperative integrations without subscribing to snapshots
- Use the concise `useXxxModel` convention for Store implementation Hooks
- Keep the original Store as the only state owner without copying snapshots or taking over its lifecycle

## 0.1.7

- Document project-local Provider composition helpers and clarify Provider props versus React keys
- Make the one-line installer work with every compatible coding agent instead of targeting Codex only

## 0.1.6

- Add Shiki TypeScript highlighting to the homepage usage example
- Make the homepage Counter and selector guide User examples self-contained with imports

## 0.1.5

- Add a distributable Kerros Agent Skill for compatible coding agents
- Add a copyable one-line coding-agent installer to every localized homepage and package README
- Include the Skill in the npm package and expose it through the standard skills CLI

## 0.1.4

- Put the complete usage example before installation and positioning content in every package README
- Add a localized three-step usage example before the homepage feature cards

## 0.1.3

- Update the npm banner to match the new state-sharing positioning
- Explain how selector subscriptions avoid Context-wide consumer rerenders

## 0.1.2

- Rewrite the homepage and package introduction around state sharing instead of state management
- Add a dedicated positioning section to the custom Rspress homepage
- Simplify the introduction with direct Hook, Provider, and selector examples

## 0.1.1

- Add Kerros logo, banner, favicon, and a custom Rspress theme
- Rewrite the npm README with package-manager guidance, recipes, and seven language editions
- Expand the documentation with introductions, architecture patterns, and testing guides in all locales
- Add npm, pnpm, Yarn, and Bun installation tabs

## 0.1.0

- Add selector-first `createStore` API with top-level shallow equality.
- Add stable Provider containers and explicit cross-store composition.
- Support React 17, 18, and 19 through the official external-store shim.
- Add seven-language Rspress documentation and compatibility tests.
