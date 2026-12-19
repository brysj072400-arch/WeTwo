# 第三方声明

下表记录小屋的直接依赖。精确版本、安装来源及传递依赖以 `package-lock.json` 为准，每个包随附的 `LICENSE`、`NOTICE` 和版权声明以该包的内容为准。

| 项目 | 用途 | 许可证 |
| --- | --- | --- |
| [Node.js](https://github.com/nodejs/node) 与内置 SQLite | Windows 运行时、SQLite WAL 和在线快照 | Node.js MIT 及随附声明，SQLite 公共领域 |
| [Fastify](https://github.com/fastify/fastify)、[@fastify/cookie](https://github.com/fastify/fastify-cookie)、[@fastify/multipart](https://github.com/fastify/fastify-multipart)、[@fastify/rate-limit](https://github.com/fastify/fastify-rate-limit)、[@fastify/static](https://github.com/fastify/fastify-static) | Web 内核和 HTTP 插件 | MIT |
| [Vue](https://github.com/vuejs/core)、[Vue Router](https://github.com/vuejs/router)、[Vant](https://github.com/vant-ui/vant) | 页面、路由和移动端控件 | MIT |
| [Vite](https://github.com/vitejs/vite)、[Vite Plugin Vue](https://github.com/vitejs/vite-plugin-vue)、[Vue Language Tools](https://github.com/vuejs/language-tools) | 构建、编译与类型检查 | MIT |
| [TypeScript](https://github.com/microsoft/TypeScript)、[Playwright](https://github.com/microsoft/playwright) | 类型检查和浏览器验收 | Apache-2.0 |
| [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) | Node 和 tar-stream 类型 | MIT |
| [Lucide](https://github.com/lucide-icons/lucide)、[YAML](https://github.com/eemeli/yaml) | 图标、配置解析 | ISC；Lucide 另有继承图标的 MIT 声明 |
| [Ajv](https://github.com/ajv-validator/ajv)、[PhotoSwipe](https://github.com/dimsemenov/PhotoSwipe)、[justified-layout](https://github.com/flickr/justified-layout)、[tar-stream](https://github.com/mafintosh/tar-stream) | 配置校验、手势相册、照片宽高比排版和流式归档 | MIT |
| [web-push](https://github.com/web-push-libs/web-push) | VAPID Web Push 加密与发送 | MPL-2.0 |
| [Sharp](https://github.com/lovell/sharp) | 缩略图、预览和元数据处理 | Apache-2.0，随附原生组件有各自声明 |
| [libheif-js](https://github.com/catdad-experiments/libheif-js/tree/d8ec4bc3bc5bf8055975577bccbbc7e1d7313c2d) | 服务端 HEIC 解码 | LGPL-3.0，随附解码器组件以其声明为准 |
| [age-encryption](https://github.com/FiloSottile/typage) | age 流式加密 | BSD-3-Clause |
| [AndroidX Activity](https://developer.android.com/jetpack/androidx/releases/activity)、[AndroidX Core](https://developer.android.com/jetpack/androidx/releases/core) 与 [AndroidX WebKit](https://developer.android.com/jetpack/androidx/releases/webkit) | Android 生命周期、窗口适配与安全 WebView 消息桥 | Apache-2.0 |

`libheif-js` 1.23.5 作为独立 npm 依赖，由服务端 Worker 加载。模块源码和构建脚本见表中锁定的上游提交，底层库见 [libheif](https://github.com/strukturag/libheif)。对外分发包含此库或 Sharp 原生组件的安装包时，应随包保留适用的版权和许可证、提供所分发版本的对应源码或符合条款的获取方式，并允许替换相应库。有 HEIC 解码需求的本机部署直接使用 `npm ci` 安装锁定依赖。

[Our Nest](https://github.com/rick-ben/our-nest) 用作情侣空间的信息组织参考，项目中的界面和业务代码在本小屋内编写。跨网接入文档使用另行安装的 [Tailscale](https://github.com/tailscale/tailscale) 客户端。Tailscale 开源仓库采用 BSD-3-Clause，客户端和托管服务遵循各自的分发与使用条款。

[Zvycha](https://github.com/AnnKuts/zvycha-app)、[PairNest](https://github.com/YourSigh/pairnest) 与 [Togetherly](https://github.com/THET1ME-1/Togetherly) 用于研究双人陪伴、共同宠物与相册互动的产品思路；本仓库没有复制其实现代码。PairNest 使用 AGPL-3.0，Togetherly 使用 GPL-3.0。Flickr justified-layout 作为 MIT 依赖单独安装并保留原始许可证。
