import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isIPv4 } from 'node:net'
import { resolve } from 'node:path'
import { Ajv } from 'ajv'
import { parseDocument } from 'yaml'
import type { Theme } from '../shared/protocol.js'
import { plugins } from './generated/plugins.js'

export const projectDir = resolve(import.meta.dirname, '../../../..')
export const configPath = () => resolve(process.env.XIAOWU_CONFIG ?? resolve(projectDir, existsSync(resolve(projectDir,'config/config.yaml')) ? 'config/config.yaml' : 'config/example.yaml'))
export const dataPath = () => resolve(process.env.XIAOWU_DATA_DIR ?? resolve(projectDir, 'data'))
export const webPath = resolve(projectDir, 'dist/client')
export const lanCertificateDir = resolve(projectDir, '.local/lan')

export interface LanConfig { address: string; prefixLength: number; port: number; allowedClients?: string[] }

export function lanOrigin(lan: LanConfig): string {
  return `https://${lan.address}:${lan.port}`
}

export interface HutConfig {
  version: number
  app: { name: string; timezone: string; welcome: string }
  server: { port: number; httpsOrigins: string[]; lan?: LanConfig }
  access: { sessionDays: number }
  theme: Theme
  plugins: Record<string, { enabled: boolean; options: Record<string, unknown> }>
}

const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum })
const privateIpv4 = (address: string) => isIPv4(address) && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(address)
const color = { type: 'string', pattern: '^#[a-fA-F0-9]{6}$' }
const shape = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
})
const theme = shape({
  background: color, surface: color, ink: color, muted: color, accent: color, soft: color, border: color,
  radius: integer(4, 36), touchSize: integer(48, 64),
  font: { type: 'string', enum: ['system', 'serif'] },
  shadow: { type: 'string', enum: ['gentle', 'flat'] },
}, ['background', 'surface', 'ink', 'muted', 'accent', 'soft', 'border', 'radius', 'touchSize'])
const pluginConfig = shape({ enabled: { type: 'boolean' }, options: { type: 'object' } }, ['enabled'])
const schema = shape({
  version: { const: 1 },
  app: shape({ name: string(32), timezone: string(70), welcome: string(120) }),
  server: shape({
    port: integer(1024, 65535),
    httpsOrigins: { type: 'array', maxItems: 8, uniqueItems: true, items: string(250) },
    lan: shape({
      address: string(15), prefixLength: integer(8, 30), port: integer(1024, 65535),
      allowedClients: { type: 'array', maxItems: 2, uniqueItems: true, items: string(15) },
    }, ['address', 'prefixLength', 'port']),
  }, ['port', 'httpsOrigins']),
  access: shape({ sessionDays: integer(1, 90) }),
  theme,
  plugins: { type: 'object', additionalProperties: pluginConfig },
})
const ajv = new Ajv({ allErrors: true })
const validate = ajv.compile<HutConfig>(schema)
const pluginValidators = new Map(plugins.map(({ manifest, definition }) => [manifest.id, ajv.compile(definition.schema)]))

export async function readConfig(file = configPath()): Promise<HutConfig> {
  const document = parseDocument(await readFile(file, 'utf8'))
  if (document.errors.length) throw new Error(`${file}\n${document.errors[0].message}`)
  const config: unknown = document.toJS({ maxAliasCount: 12 })
  if (!validate(config)) {
    throw new Error(`${file}\n${validate.errors?.map(error => `${error.instancePath || '/'} ${error.message} ${JSON.stringify(error.params)}`).join('\n')}`)
  }
  try {
    new Intl.DateTimeFormat('zh-CN', { timeZone: config.app.timezone })
  } catch {
    throw new Error(`${file} /app/timezone 需要有效的 IANA 时区，例如 Asia/Shanghai`)
  }
  for (const value of config.server.httpsOrigins) {
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' || url.origin !== value) throw new Error('invalid origin')
    } catch {
      throw new Error(`${file} /server/httpsOrigins 需要完整的 HTTPS 来源，末尾去掉斜杠`)
    }
  }
  const lan = config.server.lan
  if (lan) {
    if (!privateIpv4(lan.address)) {
      throw new Error(`${file} /server/lan/address 需要局域网的私有 IPv4 地址`)
    }
    if (lan.allowedClients?.some(address => !privateIpv4(address) || address === lan.address)) {
      throw new Error(`${file} /server/lan/allowedClients 需要填写手机在 Wi-Fi 下的私有 IPv4 地址`)
    }
    if (config.server.httpsOrigins.some(origin => new URL(origin).hostname === lan.address)) {
      throw new Error(`${file} /server/lan/address 的入口需通过 lan 配置`)
    }
  }
  for (const id of Object.keys(config.plugins)) {
    if (!pluginValidators.has(id) && config.plugins[id].enabled) {
      throw new Error(`${file} /plugins/${id} 已启用，请安装插件并重新构建，或把 enabled 改为 false`)
    }
  }
  for (const { manifest, definition } of plugins) {
    const entry = config.plugins[manifest.id] ?? { enabled: false, options: {} }
    const options = { ...definition.defaults, ...entry.options }
    const validator = pluginValidators.get(manifest.id)
    if (validator && !validator(options)) {
      throw new Error(`${file}\n${validator.errors?.map(error => `/plugins/${manifest.id}/options${error.instancePath} ${error.message} ${JSON.stringify(error.params)}`).join('\n')}`)
    }
    config.plugins[manifest.id] = { enabled: entry.enabled, options }
  }
  config.theme.font ??= 'system'
  config.theme.shadow ??= 'gentle'
  return config
}
