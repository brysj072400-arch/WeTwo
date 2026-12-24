# 我们俩 · WeTwo

![我们俩，两个账号、一个自托管空间](docs/media/hero.webp)

**一人点亮一颗星，两部手机就能一起看极光。** 想跟喜欢的人养一只小狐狸、交换一幅星光画，或者给未来的自己寄一封信？把它们放在自己能够管理的双人空间里。

**QQ 共建群　1141074386**　欢迎用 QQ 搜群号，一起试用、提建议、做插件。

[看预告 · 点亮两颗星](https://brysj072400-arch.github.io/WeTwo/) · [想法讨论](https://github.com/brysj072400-arch/WeTwo/discussions/4) · [反馈问题](https://github.com/brysj072400-arch/WeTwo/issues/new/choose) · [认领第一个任务](https://github.com/brysj072400-arch/WeTwo/issues?q=is%3Aopen+label%3A%22good+first+issue%22) · [提交改动](CONTRIBUTING.md) · [查看版本](https://github.com/brysj072400-arch/WeTwo/releases)

![两位演示用户先后点亮星星，两个页面同时出现极光](docs/media/aurora.webp)

### 用两个窗口试试看

安装 Node.js 24.15 或更高的 24.x 版本，在项目根目录执行以下命令。

```sh
npm ci
npm run build
npm run demo
```

终端给出一个本机地址和两组临时账号。用普通窗口和无痕窗口分别登录，在「一起」找到「双人极光」。一边点亮，另一边接上。试着收回一颗星，看看另一边的天色。

演示仅监听本机随机端口，正常按 Ctrl+C 退出后清理临时目录。请使用虚构内容。在 Windows PowerShell 遇到脚本策略限制，可用 `npm.cmd` 代替 `npm`。

### 季节主题 · 平安夜，窗里有灯

雪橇从月亮前经过，远处的木屋亮着灯。点一下登录页的夜空，雪里会绽开一小簇金色星光。

| 在哪里看 | 圣诞主题的样子 |
| --- | --- |
| 登录页、默认首页封面 | 极光缓慢飘移，流星划过，彩灯和树顶金星明暗交替。雪松、铃铛、礼物盒和围着红围巾的雪人，藏在近处的雪坡上。 |
| 换过封面的首页 | 保留原照片，角落只留一棵小树和灯串。日期与在一起的天数照常显示。 |
| 留言、相册等内页 | 雪花退到边缘，留出阅读和操作空间。系统或应用开启「减少动态效果」后，装饰保持静止。 |

**什么时候出现？** 默认每年北京时间 **12 月 24 日 00:00 至 12 月 27 日 00:00 前** 展示。跨午夜或从后台回来都会重新判断。登录卡片和应用顶栏都有雪花按钮，点一下关闭，再点一下恢复。选择通过 `localStorage` 保存在当前设备的这个浏览器或应用里，不影响另一人。手动关闭优先，刷新后仍有效。

**现在就想看？** 在 [季节配置](src/client/seasons/settings.ts) 里把 `{ id: 'christmas', mode: 'auto' }` 的模式改成 `'on'`，再运行 `npm run build` 和 `npm run demo`。预览完改回 `'auto'` 并重新构建。

| 部署模式 | 效果 |
| --- | --- |
| `auto` | 只在主题定义的日期内提供开关，节后恢复原外观。 |
| `on` | 全年提供该主题，适合预览。仍尊重设备上的关闭选择。 |
| `off` | 不显示该主题或它的开关。 |

#### 一起做下一个节日

1. 在 `src/client/seasons/<主题名>/theme.ts` 默认导出一个符合 [Season 接口](src/client/seasons/season.ts) 的定义。参考 [圣诞示例](src/client/seasons/christmas/theme.ts)，给它唯一的 `id`，设置图标、名称、夜色模式和问候语。比如 `matches: (month, day) => month === 2 && day === 14`。
2. 提供场景组件 `scene`（`entrance` 表示登录页，`photo` 表示已选封面）和装饰组件 `overlay`（接收 `night`、`still`、`paused`）。同目录 CSS 会自动加载，用自己的 `[data-season="主题名"]` 或唯一类名前缀限定样式。装饰不拦截触摸，隐藏或卸载时停止动画。圣诞示例用内联 SVG 和一个飘雪画布，无需外部素材服务。
3. 把新主题的 `id` 和模式加入 [calendar](src/client/seasons/settings.ts)，日期重叠时排在前面的优先。重新构建，用小屏检查开关、封面和减少动效。不需要改登录逻辑、数据库或业务插件。

### 用自己的方式参与

欢迎认领 [写一句新邀请](https://github.com/brysj072400-arch/WeTwo/issues/1)、[小屏体验](https://github.com/brysj072400-arch/WeTwo/issues/2) 或 [共创定时便签](https://github.com/brysj072400-arch/WeTwo/issues/3)。

| 有什么想法 | 从哪里开始 |
| --- | --- |
| 想写一句看星星的邀请 | [改一行文字](plugins/aurora/invitations.json)，运行 `npm run test:words` |
| 想改善手机体验 | [提一个问题](https://github.com/brysj072400-arch/WeTwo/issues/new/choose)，写明机型、步骤和期望 |
| 想画一片天空 | 看看[极光画布](plugins/aurora/sky.ts)，保留静态模式和小屏可读性 |
| 想做一个小游戏或双人小工具 | [看插件指南](docs/PLUGINS.md)，先生成一个可以同步的便签 |
| 想给两个人搭建自己的实例 | 阅读[安装和数据管理](docs/SELF_HOST.md)与 [Android 构建说明](android/README.md) |

```sh
npm run plugin:new -- moon-note
npm run build
npm run demo -- moon-note
```

在「一起」找到「月光便签」。让两人同时编辑，其中一人先保存，另一人可以看到新内容并保留草稿。试着改动 `plugins/moon-note/Card.vue`，重新构建。这个名字留给你的实验，按月亮升起的时间解锁仍是共创提案。

### 今天能用什么

- **日常**　留言与引用、报平安、相册、一起养宠物、手绘星光和定时信。
- **计划**　纪念日、共享清单、约会、小本子与许愿墙。双方同意的愿望可进入本机队列，由人决定是否分享或实现。
- **扩展**　Vue 3、TypeScript、Fastify 和 SQLite。插件可提供界面、接口、数据迁移和实时更新。服务管理员决定启用哪些插件，双人空间可在设置里隐藏模块。
- **部署**　每个实例供两名用户使用。支持浏览器和自行构建的 Android 客户端。网络与系统后台策略会影响实时通知。服务器和受信任插件可以访问应用数据。

本仓库只含示例和源码。请把真实照片、聊天、访问地址、账号和密钥留在自己的部署环境。预览版欢迎试用，升级前请备份。

[MIT 许可](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)
