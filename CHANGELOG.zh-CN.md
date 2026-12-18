# 更新日志

[English](./CHANGELOG.md) | 简体中文

## 未发布

## 0.6.2

- 在 `Store<TState>` 基类上新增按选择器精细订阅的命令式 `Store.subscribe(selector, (next, previous) => void, { equalityFn?, immediate? })` 重载（支持重入安全通知），并从包入口导出 `shallowEqual` 与 `StoreSubscribeOptions`
- 同步将 ESLint 插件发布至 `0.6.2`（规则无变更）

## 0.6.1

- 将 `Store.resetStore(keys?)` 重命名为 `Store.resetState(keys?)`，与 `this.state` 和 `this.setState(...)` 保持命名对齐
- 按活跃订阅引用计数自动挂载与解绑外部 `storage` 和 `source` 监听器（零订阅时在被动读取期惰性对账），并移除 `Store.disposeStore()`
- 同步将 ESLint 插件发布至 `0.6.1`（规则无变更）

## 0.6.0

- 在 `Store<TState>` 中支持声明式字段级规则（`super(rules)` 与 `super(initialState, rules)`），用于同步 `localStorage` / `sessionStorage` / 自定义 `PersistStorage` 持久化（内置 `Date`、`Map`、`Set` JSON 保真，`ttl` 与 `expiresAt`、`version` 与 `migrate`、跨标签页 `storage` 同步），并提供 `this.resetStore(keys?)` 与 `this.disposeStore()`
- 在 `Store<TState>` 上新增单向外部数据源 `source` 字段绑定，并导出零依赖的 `fromQuery(client, query)` 辅助函数以同步 TanStack Query 缓存项
- 同步将 ESLint 插件发布至 `0.6.0`（规则无变更）

## 0.5.0

- 新增可选的 Vite 8 插件 `@violetflux/kerros/vite`：在 `vite.config.ts` 中配合 `react()` 注册一次 `kerros()` 即可启用客户端热更新，无需改动任何 Store 声明
- 在模块热更新后保持 `createStore` 与 `bindStore` 消费者与已挂载 Provider 的连接（含带 `scope` 的命令式 getter 查找）
- 通过 React Fast Refresh 刷新同模块内的具名 model Hook：兼容修改保留局部状态，Hook 签名变更时可重新挂载 Provider 并重置状态
- 在 SSR 与生产构建期间自动跳过转换
- 同步将 ESLint 插件发布至 `0.5.0`（规则无变更）

## 0.4.3

- 在 `Store<TState>` 子类构造时绑定公开原型方法，支持在 React 之外（如路由守卫、HTTP 客户端）直接从原始实例解构方法；`_` 前缀私有方法与 `getter` 不受影响
- 每次快照仍重新绑定快照方法身份，保证追踪消费者在状态变更后按预期重新执行
- 同步将运行时与 ESLint 插件发布至 `0.4.3`

## 0.4.2

- 在 `StoreSnapshot<TStore, TState>` 中使用键重映射，使解构出的 `Store` `getter` 与方法完整保留“转到定义”目标和 JSDoc 注释
- 使用函数类型交叉定义 `StoreHook`、`StoreGetter` 与 `StoreInstanceHook`，使 Hook 调用直接跳转到用户声明处，不再暴露内部调用签名
- 补充 TypeScript LanguageService 回归测试，并同步将运行时与 ESLint 插件发布至 `0.4.2`

## 0.4.1

- 移除默认实例重载 `bindStore(defaultStore)`，使所有绑定的外部 Store Hook 继续要求显式挂载 `<Provider store={...}>` 作用域边界
- 保留可选的 `Store<TState>` 基类以及自定义 `ExternalStore` 原型方法的 `this` 保持能力
- 同步将运行时与 ESLint 插件发布至 `0.4.1`

## 0.4.0

- 新增可选的 `Store<TState>` 基类，提供只读 `state`、浅合并 `setState()`，以及自动合并状态、公开 `getter` 与公开方法的惰性纯对象快照
- 支持向 `bindStore(defaultStore)` 传入默认外部 Store 实例，并允许在测试与 SSR 中通过 Provider 覆盖
- 保持自定义 `ExternalStore` 类原型上 `getSnapshot()` 与 `subscribe()` 方法的 `this` 指向
- 补充回归测试并更新高级用法文档、README 与 Kerros Skill
- 同步将运行时与 ESLint 插件发布至 `0.4.0`（插件规则保持兼容无变更）

## 0.3.5

- 允许 `ref()` 直接接收 `null` 与 `undefined` 并完整保留输入类型
- 在空值与对象替换之间保持可选对象的引用原子性
- 补充可空值回归测试并更新 API 文档、README 与 Kerros Skill
- 同步将运行时与 ESLint 插件发布至 `0.3.5`（插件规则无变更）

## 0.3.4

- 将类型感知的 ESLint 规则集替换为单个轻量 `recommended` 预设中的 6 条文件内语法规则
- 移除 TypeScript Project Service、跨文件推导、深层语义规则与全程序 Store 依赖图

## 0.3.3

- 允许 `no-broad-store-access` 默认放行 `createStore` model 内部有意的完整 Store 适配，保留 `includeStoreModels` 供更严格的项目开启

## 0.3.2

- 允许 `no-broad-store-access` 默认放行对嵌套对象字段的宽泛操作，保留 `includeObjectFields` 供更严格的项目开启

## 0.3.1

- 通过流式处理路径敏感上下文替代全量保留路径，限制 ESLint 调用路径分析的内存占用
- 复用调用图索引并在命中首条匹配路径后立即停止分析
- 补充高分支复杂度下的 Store 修改与渲染快照分析回归测试

## 0.3.0

- 为 `createStore` 新增第三个返回值 getter，支持在 React 之外命令式读取最新已提交的 Provider
- 支持可选的 `string | number | symbol` Provider `scope`（精确匹配、后挂载遮蔽与卸载自动回退）
- 保持 Provider 隔离、Strict Mode 清理、SSR 边界以及现有的双元素解构写法兼容
- 扩展 ESLint 命名规则、七语言文档、README 与 Kerros Skill

## 0.2.4

- 在自动访问追踪期间将 React 17/18 元素、React 19 过渡元素与 Portal 保持为精确原子值
- 允许标准 `useRef` 与 `createRef` 容器在 React 17、18、19 下直接透传 Store 快照
- 新增 `ref()` 作为不兼容 Proxy 的第三方对象的精确身份逃生口
- 将适配后的访问追踪核心收归仓库内维护，使 React 原子值检测保持惰性而无需扫描完整快照
- 在官网、README 与 Kerros Skill 中明确原子值变更、延迟读取、宽泛订阅与严格身份边界

## 0.2.3

- 在文档中将无 selector 的 Hook 返回值统一表述为只读追踪渲染快照
- 移除过于严格的 `require-immediate-store-access` ESLint 规则，并支持追踪经由局部快照别名的宽泛读取

## 0.2.2

- 在未变更渲染间复用已提交的 Proxy 缓存与依赖路径，降低无 selector 自动追踪开销
- 修复各语言首页主示例与定位文案，统一展示无 selector 自动追踪
- 将文档门禁扩展覆盖至自定义首页主题
- 在 ESLint 插件中支持 TypeScript 6.0，并在 CI 中验证 TypeScript 5.9/6.0 兼容性

## 0.2.1

- 将 Kerros Skill 与所有语言主文档更新为默认教授无 selector 自动追踪
- 新增文档门禁，防止主示例退回强制要求 selector 的写法

## 0.2.0

- 将 `createStore` 与 `bindStore` 的无 selector Store Hook 默认改为基于已提交渲染的属性访问追踪
- 为派生值与测量后的热点保留顶层浅比较的显式对象 selector
- 新增 `{ tracking: false }` 整库顶层浅比较模式（原始快照采用 `Object.is`，集合与类实例采用引用语义）
- 新增 `@violetflux/eslint-plugin-kerros`，提供 17 条类型感知规则、严格的 `recommendedTypeChecked` 与低开销的 `fastTypeChecked` 预设
- 新增面向真实 `createStore` 与 `bindStore` 的大规模运行时与 ESLint 压力基准测试
- 通过 Trusted Publisher 发布工作流同步发布 `0.2.0` 运行时与 ESLint 插件

## 0.1.9

- 通过带 npm provenance 的 Trusted Publisher 工作流重新发布 `0.1.8` 功能集

## 0.1.8

- 新增高级 `bindStore` 集成，支持直接对已有无头外部 Store 建立 selector 订阅
- 暴露可选的实例 Hook 供嵌套命令式集成使用（不订阅快照更新）
- 采用简洁的 `useXxxModel` 约定命名 Store 实现 Hook
- 保持原 Store 为唯一状态所有者，不复制快照也不接管其生命周期

## 0.1.7

- 补充项目内 Provider 组合辅助函数说明，并厘清 Provider props 与 React `key` 的区别
- 使一行安装命令兼容所有主流 Coding Agent，不再仅针对 Codex

## 0.1.6

- 为首页用法示例接入 Shiki TypeScript 语法高亮
- 为首页 Counter 与 selector 指南中的 User 示例补齐完整导入语句使其可独立运行

## 0.1.5

- 新增面向主流 Coding Agent 的可分发 Kerros Agent Skill
- 在各语言首页与包 README 中提供可一键复制的 Agent 安装命令
- 将 Skill 纳入 npm 发布包并支持通过标准 skills CLI 安装

## 0.1.4

- 在各语言包 README 中将完整用法示例提前至安装与定位说明之前
- 在首页特性卡片前新增本地化的三步上手代码示例

## 0.1.3

- 更新 npm 横幅以匹配状态共享定位
- 说明 selector 订阅如何避免 Context 级全量消费者重渲染

## 0.1.2

- 围绕“状态共享”而非“状态管理”重写首页与包介绍
- 在自定义 Rspress 首页新增产品定位章节
- 用直观的 Hook、Provider 与 selector 示例简化入门介绍

## 0.1.1

- 新增 Kerros 标志、横幅、站点图标与自定义 Rspress 主题
- 重写 npm README，补充包管理器指引、常用配方与七语言版本
- 在全部语言中扩展入门介绍、架构模式与测试指南
- 新增 npm、pnpm、Yarn 与 Bun 安装切换标签页

## 0.1.0

- 新增基于顶层浅比较的 selector-first `createStore` API
- 新增稳定的 Provider 容器与显式跨 Store 组合能力
- 通过官方 external-store shim 支持 React 17、18 与 19
- 新增七语言 Rspress 文档站点与兼容性测试
