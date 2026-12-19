# Android 客户端

先在项目根目录构建 Web 资源，再使用 Gradle 8.13、JDK 21 和 Android SDK 36 构建。配置本机的 JAVA_HOME 和 ANDROID_HOME。仓库未捆绑工具链。

```sh
npm ci
npm run build
gradle -p android -PxiaowuOrigin=https://hut.example.org :app:assembleDebug :app:lintDebug
```

替换为自己服务器的 HTTPS 来源，同时在服务端 `server.httpsOrigins` 中放行。默认域名只作占位。调试安装包位于 `android/app/build/outputs/apk/debug/`，应用 ID 为 `org.wetwo.community`。通知需要在设备上授予权限，省电和后台策略会影响送达。

发布自己的版本时，请在用户目录的 Gradle 配置里设置 `xiaowuReleaseStoreFile`、`xiaowuReleaseStorePassword`、`xiaowuReleaseKeyAlias` 和 `xiaowuReleaseKeyPassword`，使用自己的签名并运行 `:app:assembleRelease`。将 `xiaowuVersionCode` 与根目录 index.html 中的 xiaowu-android 版本同步递增，重新构建 Web 资源。同一安装渠道持续使用相同应用 ID、签名及 HTTPS 来源。请勿提交签名文件、密码、local.properties 或 APK。
