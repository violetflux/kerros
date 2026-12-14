import { useRef, useState } from 'react'
import { parseAst, transformWithOxc } from 'vite'
import { expect, it, vi } from 'vitest'
import { createStore } from '../src'
import { kerros } from '../src/vite'
import { act, render } from './render'

// Install the same runtime as the Vite preamble before React DOM loads.
const refresh = await vi.hoisted(async () => {
  const { createRequire } = await import('node:module')
  const { pathToFileURL } = await import('node:url')
  const entry = createRequire(import.meta.url).resolve('@vitejs/plugin-react')
  const runtime = await import(new URL('./refresh-runtime.js', pathToFileURL(entry)).href)
  runtime.injectIntoGlobalHook(globalThis)
  return runtime
})

/** Load each update as a fresh module while keeping Vite's per-file hot data. */
async function load(data: object, factor: number, extraHook = false) {
  const source = `
    import { createStore } from '@violetflux/kerros'
    function useCounterModel() {
      ${extraHook ? 'useRef(null)' : ''}
      const [count, setCount] = useState(1)
      return { count, setCount, derived: count * ${factor} }
    }
    const [useCounter, CounterProvider, getCounter] = createStore(useCounterModel)
  `
  const code = await transform(source)
  const evaluate = new Function('createStore', 'useRef', 'useState', 'hot', 'runtime', [
    code.replace(/import .* from ['"]@violetflux\/kerros['"]/, '')
      .replace(/import \* as (\w+) from ['"]\/@react-refresh['"]/, 'const $1 = runtime')
      .replace(/import\.meta\.hot/g, 'hot'),
    'return { useCounter, CounterProvider, getCounter }',
  ].join('\n'))
  return evaluate(createStore, useRef, useState, { data }, refresh)
}

/** Run the plugin in a Vite React client environment. */
async function transform(source: string) {
  const plugin = kerros()
  if (typeof plugin.configResolved === 'function') {
    Reflect.apply(plugin.configResolved, {}, [{
      plugins: [{ name: 'vite:react-refresh' }],
      server: { hmr: true },
    }])
  }
  if (typeof plugin.transform !== 'function')
    throw new Error('Missing Vite transform')
  const { code } = await Reflect.apply(plugin.transform, { parse: parseAst }, [source, '/counter.ts'])
  return code as string
}

it('refreshes a mounted Provider and resets only when the model Hook signature changes', async () => {
  const data = {}
  const { CounterProvider, useCounter, getCounter } = await load(data, 1)
  const Consumer = () => <span>{useCounter().derived}</span>
  const view = await render(<CounterProvider><Consumer /></CounterProvider>)
  await act(() => getCounter().setCount(5))

  vi.useFakeTimers()
  try {
    const updates = [
      [2, false, 10],
      [3, false, 15],
      [4, true, 4],
      [5, false, 5],
    ] as const
    for (const [factor, extraHook, expected] of updates) {
      await act(async () => {
        await load(data, factor, extraHook)
        await vi.runAllTimersAsync()
      })
      expect(view.container.textContent).toBe(String(expected))
      expect(getCounter().derived).toBe(expected)
    }
  }
  finally {
    vi.useRealTimers()
  }
})

it('reuses the signatures Oxc already emitted for a JSX module without a component export', async () => {
  const jsx = await transformWithOxc(`
    import { createStore } from '@violetflux/kerros'
    function useItemModel() { return { item: useState(0) } }
    export const [useItem, ItemProvider] = createStore(useItemModel)
  `, 'item.tsx', { jsx: { development: true, refresh: true } })
  expect(jsx.code).toContain('$RefreshSig$(')
  const code = await transform(jsx.code)
  expect(code.match(/_s\d*\(useItemModel,/g)).toHaveLength(1)
  expect(code).not.toContain('$RefreshSig$(')
  expect(() => parseAst(code)).not.toThrow()
})
