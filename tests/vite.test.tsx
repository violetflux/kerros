import { useState } from 'react'
import { parseAst } from 'vite'
import { describe, expect, it } from 'vitest'
import { bindStore, createStore } from '../src'
import { kerros } from '../src/vite'
import { act, render } from './render'

/** Run the plugin after TypeScript and JSX have been lowered, as Vite does. */
function transform(code: string, ssr = false) {
  const { transform } = kerros()
  if (typeof transform !== 'function')
    throw new Error('Missing Vite transform')

  return Reflect.apply(transform, { parse: parseAst }, [code, '/stores.ts', { ssr }])
}

/** Evaluate a new copy of the module against the same per-module Vite data object. */
function load(data: object, initial = 1) {
  const source = `
    import { createStore as make, bindStore } from '@violetflux/kerros'
    function useModel() {
      const [count, setCount] = useState(${initial})
      return { count, setCount }
    }
    const [useCount, Provider, getCount] = make(useModel)
    const [useOther, OtherProvider, getOther] = make(useModel, { tracking: false },)
    const [useExternal, ExternalProvider, useInstance] = bindStore('Counter')
  `
  const { code } = transform(source)
  const evaluate = new Function('make', 'bindStore', 'useState', 'hot', [
    code.replace(/import .* from '@violetflux\/kerros'/, '').replaceAll('import.meta.hot', 'hot'),
    'return { useCount, Provider, getCount, useOther, OtherProvider, getOther, useExternal, ExternalProvider, useInstance }',
  ].join('\n'))

  return evaluate(createStore, bindStore, useState, { data })
}

describe('Kerros Vite HMR', () => {
  it('connects new consumers and scoped getters to the mounted Provider without sharing other declarations', async () => {
    const data = {}
    const old = load(data)
    const view = await render(<old.Provider scope="main"><old.OtherProvider /></old.Provider>)
    await act(() => old.getCount().setCount(7))

    const next = load(data, 2)
    const Header = () => <span>{next.useCount().count}/{next.useOther().count}</span>
    await view.rerender(<old.Provider scope="main"><old.OtherProvider><Header /></old.OtherProvider></old.Provider>)
    expect(view.container.textContent).toBe('7/1')
    expect(next.getCount('main').count).toBe(7)
    expect(() => load({}).getCount()).toThrow('mounted Provider')
    await act(() => next.getCount().setCount(8))
    expect(view.container.textContent).toBe('8/1')

    await view.unmount()
    expect(() => next.getCount()).toThrow('mounted Provider')
    await render(<next.Provider />)
    expect(next.getCount().count).toBe(2)
  })

  it('keeps external Store instances and subscriptions available to new hooks', async () => {
    const data = {}
    const old = load(data)
    const snapshot = { count: 3 }
    const store = { getSnapshot: () => snapshot, subscribe: () => () => {} }
    const view = await render(<old.ExternalProvider store={store} />)
    const next = load(data)
    function Consumer() {
      expect(next.useInstance()).toBe(store)
      return <span>{next.useExternal().count}</span>
    }
    await view.rerender(<old.ExternalProvider store={store}><Consumer /></old.ExternalProvider>)
    expect(view.container.textContent).toBe('3')
  })

  it('only instruments top-level Kerros declarations in client development', () => {
    const source = `
      import * as K from '@violetflux/kerros'
      import { createStore } from 'unrelated'
      export const [useOne] = K.bindStore()
      const group = K.createStore(useModel, options)
      const [useTwo] = createStore(other)
      function local() { const [useThree] = K.createStore(useModel); return useThree }
    `
    expect(kerros().apply).toBe('serve')
    expect(transform(source, true)).toBeNull()
    expect(transform('const data = createStore(model)')).toBeNull()
    const { code, map } = transform(source)
    expect(code).toContain('createStore(other)')
    expect(code).toContain('const [useThree] = K.createStore(useModel)')
    expect(code.match(/\.data\[/g)).toHaveLength(2)
    expect(map.mappings).toBeTruthy()
    expect(() => parseAst(code)).not.toThrow()
  })
})
