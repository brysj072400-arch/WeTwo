# 把两个人的数据留在自己的实例

本机演示请用 `npm run demo`。长期使用时，请从一份干净的源码副本开始。准备 Node.js 24.15+ 的 24.x 和 npm。

```sh
npm ci
npm run build
node -e "require('node:fs').copyFileSync('config/example.yaml','config/config.yaml',1)"
npm run setup
npm start
```

复制配置的命令会保护已经存在的文件。按终端提示创建两个账号，分别设置密码。默认入口是 [本机 4321](http://127.0.0.1:4321)，服务监听回环地址。另开终端可运行 `npm run doctor`。配置与账户数据默认保存在 `config/config.yaml` 和 `data/`。可用 `XIAOWU_CONFIG` 和 `XIAOWU_DATA_DIR` 指向独立位置。请保留数据目录的访问权限控制。

异地使用时，在自己的 HTTPS 反向代理上转发到本机端口并保留 Host，支持长连接和照片上传。把实际来源写入 `server.httpsOrigins`，例如 `["https://hut.example.org"]`，末尾不带斜杠。修改后重启服务。手机使用同一 HTTPS 入口。不要把 data、config 或整个工作目录作为静态网站目录。

### 更新和恢复

1. 在独立位置运行 `npm run backup:key -- --identity ../wetwo.agekey` 一次，妥善保管私钥和终端显示的公钥。
2. 在旧版目录运行 `npm run backup -- --recipient 公钥 --output ../wetwo-backup.age`。备份文件和私钥分开保管。
3. 运行 `npm run restore -- --input ../wetwo-backup.age --identity ../wetwo.agekey --target ../wetwo-restored` 恢复到新目录。检查恢复副本后再更新。
4. 在新目录安装和构建，停止旧进程后接入配置和数据，启动并检查两个账号。保留旧代码和对应数据快照，回退时成对恢复。

服务器能读取数据库和照片。请与另一位使用者约定备份、共享与删除方式。插件设置里的共享开关控制两人的可用模块。彻底停用插件时，将 `plugins` 下对应项的 `enabled` 设为 `false` 并重启。已存数据保留。
