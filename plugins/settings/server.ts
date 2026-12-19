import { definePlugin, HttpError } from '../../src/server/sdk.js'
import { transaction } from '../../src/server/storage.js'
import { backgroundSections, configurableModules } from './types.js'

const colorSchema = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
const colorBody = { type: 'object', additionalProperties: false, required: ['color'], properties: { color: { anyOf: [colorSchema, { type: 'null' }] } } }
const visibilityBody = { type: 'object', additionalProperties: false, required: ['visible'], properties: { visible: { type: 'boolean' } } }

function readableColor(value: string): boolean {
  const channels = value.slice(1).match(/../g)?.map(channel => Number.parseInt(channel, 16) / 255)
  if (!channels || channels.length !== 3) return false
  const [r, g, b] = channels.map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
  return .2126 * r + .7152 * g + .0722 * b >= .68
}

export default definePlugin({
  defaults: {},
  schema: { type: 'object', additionalProperties: false },
  migrations: [`
    CREATE TABLE settings_preferences (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      backgrounds TEXT NOT NULL,
      hidden_modules TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;
    INSERT INTO settings_preferences (id, backgrounds, hidden_modules, updated_at)
      VALUES (1, '{}', '[]', 0);
  `],
  mount({ routes, storage: { db }, events }) {
    const get = db.prepare('SELECT backgrounds, hidden_modules AS hiddenModules FROM settings_preferences WHERE id = 1')
    const save = db.prepare('UPDATE settings_preferences SET backgrounds = ?, hidden_modules = ?, updated_at = ? WHERE id = 1')

    routes.get('/', async () => {
      const row = get.get()
      if (!row) throw new HttpError(503, '小屋设置暂时无法读取')
      try {
        return { backgrounds: JSON.parse(String(row.backgrounds)), hiddenModules: JSON.parse(String(row.hiddenModules)) }
      } catch {
        throw new HttpError(503, '小屋设置需要重新整理')
      }
    })
    routes.put<{ Params: { section: string }; Body: { color: string | null } }>('/backgrounds/:section', {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: { params: { type: 'object', additionalProperties: false, required: ['section'], properties: { section: { type: 'string', enum: backgroundSections } } }, body: colorBody },
    }, async request => {
      const { section } = request.params
      const { color } = request.body
      if (color && !readableColor(color)) throw new HttpError(400, '背景颜色太深了，请选择较浅的颜色以保证文字清晰')
      const current = get.get()
      if (!current) throw new HttpError(503, '小屋设置暂时无法读取')
      const backgrounds = JSON.parse(String(current.backgrounds)) as Record<string, string>
      if (color) backgrounds[section] = color.toUpperCase()
      else delete backgrounds[section]
      transaction(db, () => save.run(JSON.stringify(backgrounds), String(current.hiddenModules), Date.now()))
      events.publish('settings.changed.v1', {})
      return { backgrounds, hiddenModules: JSON.parse(String(current.hiddenModules)) }
    })
    routes.put<{ Params: { id: string }; Body: { visible: boolean } }>('/modules/:id', {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { params: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', enum: configurableModules } } }, body: visibilityBody },
    }, async request => {
      const current = get.get()
      if (!current) throw new HttpError(503, '小屋设置暂时无法读取')
      const hiddenModules = JSON.parse(String(current.hiddenModules)) as string[]
      const hidden = new Set(hiddenModules)
      if (request.body.visible) hidden.delete(request.params.id)
      else hidden.add(request.params.id)
      const updated = [...hidden].filter(id => configurableModules.includes(id as typeof configurableModules[number]))
      transaction(db, () => save.run(String(current.backgrounds), JSON.stringify(updated), Date.now()))
      events.publish('settings.changed.v1', {})
      return { backgrounds: JSON.parse(String(current.backgrounds)), hiddenModules: updated }
    })
  },
})
