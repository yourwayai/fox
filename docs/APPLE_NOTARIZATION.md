# macOS Apple Developer 签名与自动化公证指南

Fox 已在代码工程与 CI/CD 流水线中完成 **Apple Developer ID 代码签名、Hardened Runtime 与 `xcrun notarytool` 自动化公证** 配置，以消除 macOS Gatekeeper 的第三方应用拦截提示。

---

## 一、工程内已就绪的基础配置

- **[src-tauri/tauri.conf.json](../src-tauri/tauri.conf.json)**：已启用 `bundle.macOS.hardenedRuntime: true`、`minimumSystemVersion: "10.15"` 与 `entitlements: "Entitlements.plist"`。
- **[src-tauri/Entitlements.plist](../src-tauri/Entitlements.plist)**：已配置符合 Developer ID 分发标准的最小权限声明（`com.apple.security.network.client`）。
- **[scripts/make-dmg.mjs](../scripts/make-dmg.mjs)**：当存在 `APPLE_SIGNING_IDENTITY` 环境变量时，自动对 `Fox.app`（启用 Hardened Runtime 与时间戳）及输出的 `.dmg` 镜像签名。
- **[scripts/notarize-macos.mjs](../scripts/notarize-macos.mjs)**（`npm run notarize:macos`）：支持本地一键完成签名、`xcrun notarytool submit --wait` 提交公证、`xcrun stapler staple` 装订票据以及 `spctl` Gatekeeper 校验。
- **[.github/workflows/release.yml](../.github/workflows/release.yml)**：推送 `v*` 标签发版时，若仓库已配置 Apple 凭据 Secrets，自动对 `aarch64` 与 `x64` 两个架构的 macOS 产物执行签名、公证、装订与验证；未配置 Secrets 时自动优雅降级为未签名构建，不会阻断流水线。
- 公证脚本优先使用钥匙串 Profile，其次使用 App Store Connect API Key，最后才回退到 Apple ID App 专用密码；脚本会对命令参数与子进程输出脱敏。CI 只把选中的一种公证凭据交给构建步骤。

---

## 二、GitHub Actions 自动公证配置（推荐：App Store Connect API Key）

在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中添加以下 Secrets。CI 优先选择完整的 App Store Connect API Key 配置；Apple ID 组合仅作为兼容回退：

| Secret 名称 | 说明 |
| :--- | :--- |
| `APPLE_CERTIFICATE` | `Developer ID Application` 证书（`.p12`）的 Base64 编码字符串：`base64 -i cert.p12 \| pbcopy` |
| `APPLE_CERTIFICATE_PASSWORD` | 导出 `.p12` 证书时设置的保护密码 |
| `APPLE_SIGNING_IDENTITY` | 证书完整名称，例如 `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_API_KEY` | App Store Connect API Key ID（10 位字母数字） |
| `APPLE_API_ISSUER` | App Store Connect Issuer ID（UUID） |
| `APPLE_API_KEY_P8` | `.p8` 私钥文件内容（支持直接粘贴 PEM 原文或 Base64 字符串） |

> 备选方案：如果不使用 API Key，也可改配 `APPLE_ID`（Apple 账号邮箱）、`APPLE_PASSWORD`（App 专用密码）与 `APPLE_TEAM_ID`（10 位 Team ID）。

---

## 三、本地手动签名与公证步骤

### 1. 一次性的本地钥匙串凭据登记（推荐）

```bash
xcrun notarytool store-credentials "FoxNotary" \
  --apple-id "your@apple.id" \
  --team-id "YOUR_TEAM_ID"
```

命令会交互式提示输入 App 专用密码，并将凭据存入钥匙串。后续运行只需设置 `APPLE_NOTARY_PROFILE="FoxNotary"`，密码不会作为命令参数传递。

### 2. 构建、打包并公证

```bash
# 1. 构建 Tauri 应用包
npm run tauri:build

# 2. 使用 Developer ID 签名并制作 DMG
APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)" npm run bundle:dmg

# 3. 提交 Apple 公证并装订票据
APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
APPLE_NOTARY_PROFILE="FoxNotary" \
npm run notarize:macos
```

### 3. 常用辅助命令

```bash
# 演练检查将要执行的签名与公证命令（不实际调用 Apple 服务器）
npm run notarize:macos -- --dry-run

# 仅验证已有产物是否通过签名、公证票据与 Gatekeeper 检查
npm run notarize:macos -- --verify-only
```

脚本日志会隐藏认证参数；命令失败时只输出退出状态和已脱敏的工具输出，不会打印 Node.js 原始异常对象。
