import MagicString from 'magic-string'
import type { Plugin } from 'vite'

/**
 * Keep the binding for each module-level Store across Vite client updates.
 * Run after TS and JSX transforms so Vite's parser only needs to read JavaScript.
 */
export function kerros(): Plugin {
  let refresh = false
  return {
    name: 'kerros:hmr',
    apply: 'serve',
    enforce: 'post',
    configResolved(config) {
      refresh = !config.isProduction && config.server.hmr !== false
        && config.plugins.some(plugin => plugin.name === 'vite:react-refresh')
    },
    transform(code, id, options) {
      if (options?.ssr || !code.includes('@violetflux/kerros') || !/\.[cm]?[jt]sx?(?:\?|$)/.test(id))
        return null

      const { body } = this.parse(code)
      const factories = new Map<string, string>()
      const namespaces = new Set<string>()
      for (const node of body) {
        if (node.type !== 'ImportDeclaration' || node.source.value !== '@violetflux/kerros')
          continue

        for (const spec of node.specifiers) {
          if (spec.type === 'ImportNamespaceSpecifier')
            namespaces.add(spec.local.name)
          if (spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier')
            factories.set(spec.local.name, spec.imported.name)
        }
      }

      // Keep injected names clear of user imports and existing React transforms.
      let prefix = '__kerros'
      while (code.includes(prefix))
        prefix += '_'

      // Oxc also emits signature calls for JSX modules without a refresh wrapper.
      const signatures: { start: number, end: number }[] = []
      let output: MagicString | undefined
      for (const node of body) {
        const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node
        if (declaration?.type !== 'VariableDeclaration')
          continue

        for (const { id: binding, init } of declaration.declarations) {
          if (init?.type !== 'CallExpression' || init.arguments.length > 2
            || init.arguments.some(arg => arg.type === 'SpreadElement'))
            continue

          const { callee } = init
          if (callee.type === 'Identifier' && callee.name === '$RefreshSig$') {
            signatures.push(callee)
            continue
          }

          let factory: string | undefined
          if (callee.type === 'Identifier')
            factory = factories.get(callee.name)
          else if (callee.type === 'MemberExpression' && !callee.computed
            && callee.object.type === 'Identifier' && namespaces.has(callee.object.name)
            && callee.property.type === 'Identifier')
            factory = callee.property.name

          if (factory !== 'createStore' && factory !== 'bindStore')
            continue

          // Local bindings stay stable when declarations move or share a model.
          const local = binding.type === 'ArrayPattern'
            ? binding.elements.find(item => item?.type === 'Identifier')
            : binding
          if (local?.type !== 'Identifier')
            continue

          const key = JSON.stringify(`@violetflux/kerros:${factory}:${local.name}`)
          const slot = `import.meta.hot ? (import.meta.hot.data[${key}] ??= {}) : void 0`
          // Leave options and trailing commas intact. Only the plugin passes argument three.
          const args = init.arguments
          const last = args[args.length - 1]
          const end = init.end - 1
          const tail = last && code.slice(last.end, end).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
          const comma = last && !tail.includes(',') ? ', ' : ''
          output ??= new MagicString(code)
          output.appendLeft(end, comma + 'void 0, '.repeat(2 - args.length) + slot)

          if (refresh) {
            const model = args[0]
            const hooks = factory === 'bindStore'
              ? '() => []'
              : model?.type === 'Identifier' ? `() => [${model.name}]` : 'void 0'
            output.prependLeft(init.start, `${prefix}Register(`)
            output.appendLeft(init.end, `, ${key}, ${hooks})`)
          }
        }
      }

      if (!output)
        return null

      if (refresh) {
        for (const callee of signatures)
          output.overwrite(callee.start, callee.end, `${prefix}Runtime.createSignatureFunctionForTransform`)
        return addRefresh(output, id, prefix, signatures.length > 0)
      }

      return { code: output.toString(), map: output.generateMap({ hires: true }) }
    },
  }
}

/**
 * Register only Providers with the host React runtime. Leave propagation of
 * non-component exports to Vite instead of accepting the entire Store module.
 */
async function addRefresh(output: MagicString, id: string, prefix: string, hasSignatures: boolean) {
  const runtime = `${prefix}Runtime`
  const filename = JSON.stringify(id)
  output.prepend(`import * as ${runtime} from "/@react-refresh";\n`)
  output.append(`
function ${prefix}Component(type, name) {
  const family = ${filename} + " " + name
  ${runtime}.register(type, family)
  return family
}
function ${prefix}Register(binding, key, hooks) {
  if (!import.meta.hot) return binding
  const slot = import.meta.hot.data[key]
  const Provider = binding[1]
  ${runtime}.createSignatureFunctionForTransform()(Provider, key, !hooks, hooks)
  const family = ${prefix}Component(Provider, key)
  if (slot.provider) {
    ${runtime}.validateRefreshBoundaryAndEnqueueUpdate(family, { Provider: slot.provider }, { Provider })
  }
  slot.provider = Provider
  return binding
}
`)
  const code = output.toString()
  const map = output.generateMap({ hires: true, source: id, includeContent: true })
  // JSX files may already carry signatures from the React plugin.
  if (hasSignatures)
    return { code, map }

  // Plain .ts Store modules normally skip React's JSX refresh transform.
  const { transformWithOxc } = await import('vite')
  return transformWithOxc(code, id, {
    lang: 'js',
    jsx: {
      development: true,
      refresh: {
        refreshSig: `${runtime}.createSignatureFunctionForTransform`,
        refreshReg: `${prefix}Component`,
      },
    },
  }, map)
}
