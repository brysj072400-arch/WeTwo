import { mkdir, readdir, readFile, writeFile, access } from 'node:fs/promises'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const pluginRoot = resolve(root, 'plugins')
const pluginNames = (await readdir(pluginRoot, { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
  .map(entry => entry.name)
  .sort()

const reservedIds = new Set(['platform', 'auth', 'health', 'bootstrap', 'app-shell', 'downloads', 'constructor', 'prototype', 'ready', 'heartbeat', 'error', 'open', 'message', 'con', 'aux', 'nul', 'prn'])
const plugins = []
for (const name of pluginNames) {
  const folder = resolve(pluginRoot, name)
  const file = resolve(folder, 'plugin.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(name) || manifest.id !== name || reservedIds.has(name) || /^(com|lpt)[1-9]$/.test(name) ||
      typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.apiVersion !== 1 ||
      !/^\d+\.\d+\.\d+$/.test(manifest.version) || typeof manifest.client !== 'boolean') {
    throw new Error(`插件清单有误，请检查 ${file}`)
  }
  await access(resolve(folder, 'server.ts'))
  if (manifest.client) await access(resolve(folder, 'client.ts'))
  plugins.push(manifest)
}

const banner = '// 由 scripts/discover-plugins.mjs 生成。编辑插件目录后重新构建。\n'
const server = [banner]
for (const [index, plugin] of plugins.entries()) {
  server.push(`import plugin${index} from '../../../plugins/${plugin.id}/server.js'`)
}
server.push(`\nexport const plugins = [${plugins.map((plugin, index) => `{ manifest: ${JSON.stringify(plugin)}, definition: plugin${index} }`).join(',\n  ')}]\n`)

const client = [banner, 'export const pluginModules = {']
for (const plugin of plugins.filter(plugin => plugin.client)) {
  client.push(`  '${plugin.id}': () => import('../../../plugins/${plugin.id}/client.js'),`)
}
client.push('}\n')

const controls = plugins.filter(p => p.client && p.id !== 'settings').map(p=>p.id)
const topics = plugins.filter(p => p.client).map(p => p.id)
const shared = [
  banner,
  'export const configurableModules: readonly string[] = ' + JSON.stringify(controls),
  'export const liveTopics = ' + JSON.stringify(topics) + ' as const\n',
]
for (const [target, source] of [['server', server], ['client', client], ['shared',shared]]) {
  const folder = resolve(root, `src/${target}/generated`)
  await mkdir(folder, { recursive: true })
  await writeFile(resolve(folder, 'plugins.ts'), source.join('\n'))
}
console.log(`插件清单已校验（${plugins.map(plugin => plugin.id).join(', ') || '空'}）`)

