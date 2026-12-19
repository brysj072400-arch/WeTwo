# 插件开发

小屋的核心负责认证、SQLite、路由和配置。业务从 `plugins/<id>/` 注册。插件是本机受信任代码，共用服务进程和 SQLite 连接。可通过插件路由、首页插槽、事件和能力接口扩展功能。

## 从可以用的双人便签开始

先用 Node.js 24.15+ 的 24.x 安装依赖。以下命令在项目根目录执行，插件名可替换，已有目录会保留。

```sh
npm run plugin:new -- moon-note
npm run build
npm run demo -- moon-note
```

两个窗口分别登录，进入「一起」试着同时编辑。服务端保留一张共享便签与版本号。另一方先保存后，原来的草稿保留在当前页面里，读过新版本才可以继续写入。清空便签可移除正文。

| 文件 | 用来做什么 |
| --- | --- |
| `plugin.json` | 声明插件 ID、中文名、版本和客户端支持 |
| `Card.vue` | 调整卡片、输入、保存和错误处理 |
| `client.ts` | 用 `placement` 选择首页 home 或一起 together |
| `server.ts` | 增加接口、输入校验、存储和更新通知 |

带客户端的插件会自动注册实时主题。用 `events.publish('moon-note.changed.v1', {})` 告知页面有变化，客户端用 `useLiveRefresh('moon-note', refresh, 30)` 读取新状态。页面会轮询兜底。内置模块可以声明额外事件。所有客户端插件在同一版本内构建，变更后需要重新构建和重启。插件与服务进程共享权限，请先审阅插件源码。

长期使用时，在 `config/config.yaml` 的 `plugins` 下加一行 `moon-note: { enabled: true }`。启用后，双方可以在设置页使用共享开关。配置未指定的新增插件默认关闭。插件 ID 的限制见 [发现脚本](../scripts/discover-plugins.mjs)。

[双人极光](../plugins/aurora) 示范两人各自有状态、当天有效和撤回。可以单改 [邀请语](../plugins/aurora/invitations.json)，每条 1 到 26 个字。运行 `npm run test:words` 检查格式。

## 加一个服务端插件

在 `plugins/shared-counter/plugin.json` 写入以下清单。ID 与目录名一致，使用小写字母、数字和连字符，以字母开头。`platform`、`auth`、`health`、`bootstrap` 保留给核心。`apiVersion` 采用数值 `1`，`version` 使用三段数字。

```json
{
  "id": "shared-counter",
  "name": "双人计数",
  "version": "1.0.0",
  "apiVersion": 1,
  "client": false
}
```

在同一个目录创建 `server.ts`。`definePlugin` 接收选项默认值、JSON Schema、迁移与 `mount`。配置在启动时按字段合并和校验，只有明确列在 `publicOptions` 返回值里的选项会送到浏览器。

```ts
import { definePlugin } from '../../src/server/sdk.js'

type Options = { step: number }

export default definePlugin<Options>({
  defaults: { step: 1 },
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['step'],
    properties: { step: { type: 'integer', minimum: 1, maximum: 10 } },
  },
  migrations: [`
    CREATE TABLE shared_counter_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      value INTEGER NOT NULL
    ) STRICT;
    INSERT INTO shared_counter_state (id, value) VALUES (1, 0);
  `],
  mount({ routes, storage: { db, table }, options, events, capabilities }) {
    const state = table('state')
    const select = db.prepare(`SELECT value FROM ${state} WHERE id = 1`)
    const advance = db.prepare(`UPDATE ${state} SET value = value + ? WHERE id = 1 RETURNING value`)
    const read = () => ({ value: Number(select.get()?.value) })
    const release = capabilities.provide('shared-counter.read.v1', { read })
    routes.addHook('onClose', async () => { release() })
    routes.get('/', async () => read())
    routes.post('/increment', async () => {
      const updated = { value: Number(advance.get(options.step)?.value) }
      events.publish('shared-counter.changed.v1', updated)
      return updated
    })
  },
})
```

把以下节点加到 `config/config.yaml` 现有的 `plugins` 下。运行 `npm.cmd run plugins:check` 检查清单，再运行 `npm.cmd run build` 并重启。服务端入口为 `/api/shared-counter/`，写入接口为 `/api/shared-counter/increment`。核心在所有插件路由前检查登录，写操作还需要匹配来源和 CSRF。

```yaml
  shared-counter:
    enabled: true
    options:
      step: 2
```

已有迁移按数组位置记录，每个插件有独立版本。结构变化在数组末尾添加迁移，旧项保留。更新多张表时使用 `src/server/storage.ts` 提供的 `transaction`，事务提交后再发送事件。

## 接入前端

把清单的 `client` 改为 `true`，增加 `client.ts`，以默认导出声明 `ClientPlugin`。例如 [`plugins/interactions/client.ts`](../plugins/interactions/client.ts) 注册首页卡片，[`plugins/gallery/client.ts`](../plugins/gallery/client.ts) 注册带导航的页面。卡片 `area` 可选 `hero`、`quick`、`details`、`footer`，同一区域的 `order` 由小到大排列。页面路径使用该插件独有的短路径。使用 `src/client/lib/session.ts` 中的 `api` 发请求，以便处理会话和 CSRF。

在手机上使用全局 CSS 变量和至少 48 像素的触控目标。退出账号后核心会卸下客户端插件路由。新增、移走或更新插件目录后重新构建，单纯改 `enabled` 只需重启。移走插件源码前先设 `enabled: false`，目录移走和关闭开关都会保留该插件已有的数据。

## 生命周期和协作

- **挂载与卸载**　迁移成功后调用 `mount(context)`。服务退出时 Fastify 调用已注册的 `onClose`，在这里停止定时器、取消订阅、释放能力和关闭插件创建的外部资源。
- **事件**　使用带版本的名称，例如 `shared-counter.changed.v1`。`events.subscribe<T>(name, listener)` 返回取消函数。事件仅在进程内异步投递，持久状态以数据库为准。订阅者独立启动时从数据库或可选能力读取初始状态。
- **能力**　`capabilities.provide(name, implementation)` 返回释放函数。调用方可在处理请求时用 `capabilities.get<T>(name)` 查找，未提供时自行降级。读取请求时再查找，避免依赖挂载顺序。
- **本地模型**　后续可加提供 `ai.text.generate.v1` 的服务端插件，默认只连接 Windows 本机模型，设置请求超时和最大输入，等用户选择是否将选中的内容发送给模型。首版的能力注册器可直接复用。
- **数据和备份**　插件的 SQLite 表随数据库快照备份。相册原图有专用备份读取规则；新插件如需写独立文件，须同时实现对应的备份与恢复逻辑。

