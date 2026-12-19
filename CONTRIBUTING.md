# 一起做一件两个人会用的小事

先在[讨论区](https://github.com/brysj072400-arch/WeTwo/discussions)说一个场景，或在[任务列表](https://github.com/brysj072400-arch/WeTwo/issues)找到想做的改进。准备动手时，请在对应 Issue 留言认领。想写邀请语，可以直接编辑 [invitations.json](plugins/aurora/invitations.json) 并创建 Pull Request。

1. Fork 本仓库，克隆到本机，在新分支提交一项改动。
2. 用 Node.js 24.15+ 的 24.x 运行 `npm ci`。文案修改可单独运行 `npm run test:words`。
3. 运行 `npm test` 构建并检查服务端。界面改动再运行 `npm run test:browser`，默认使用本机 Chrome。也可以执行 `npx playwright install chromium`，将环境变量 `XIAOWU_PLAYWRIGHT_CHROMIUM` 设为 `1` 后重试。
4. 浏览器和安卓画面用虚构内容演示。在 Pull Request 里写出原来的困扰、现在怎么用、两人分别看见什么和用什么设备验证。关联 Issue 可写 `Closes #编号`。
5. 等维护者审阅。收到意见后继续向同一分支提交即可。

希望保留两个人自主选择的空间。请说明分享和撤回如何工作，拒绝参与时另一端会看到什么。新插件从[开发指南](docs/PLUGINS.md)开始，说明存储字段、外部服务、删除途径和依赖许可。请使用自己有权贡献的代码或素材。提交给本仓库的原创改动按 [MIT](LICENSE) 提供。

遇到可能泄漏数据的问题，请走[私下报告渠道](SECURITY.md)。讨论围绕作品和场景，尊重彼此的语言、经验和关系，避免公开私人信息、骚扰和人身攻击。维护者会处理不合适的公开内容。
