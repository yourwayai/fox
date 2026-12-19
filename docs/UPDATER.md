# Fox 自动更新配置与发布指南

Fox 使用 **Tauri Updater v2**，通过 GitHub Releases 的 `latest.json` 分发更新。更新包使用 minisign 签名，客户端在安装前用 `src-tauri/tauri.conf.json` 中的公钥校验，签名不匹配的包不会被安装。

> 本项目**不做 Apple Developer 签名与公证**。自动更新与 Apple 公证是两套独立机制：前者校验更新包，后者影响 macOS Gatekeeper 首次打开体验。
>
> 完整发版操作清单见 [RELEASE_SOP.md](RELEASE_SOP.md)。

## 仓库里有什么、没有什么

| 位置 | 内容 | 是否敏感 |
|---|---|---|
| `src-tauri/tauri.conf.json` → `plugins.updater.pubkey` | minisign **公钥** | 否，可公开 |
| `TAURI_SIGNING_PRIVATE_KEY` | minisign **私钥** | 是，只存 GitHub Secrets |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 私钥口令 | 是，只存 GitHub Secrets |

私钥绝不能写入仓库、Issue、日志或聊天记录。仓库的 `.gitignore` 已忽略 `*.key` / `*.pem`，但不要依赖它作为唯一保护。

## 一次性配置（需要手工完成）

在 GitHub 仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加：

1. `TAURI_SIGNING_PRIVATE_KEY`
   - 值为私钥文件内容（`tauri signer generate` 生成的 `.key` 全文），不是文件路径。
2. `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
   - 生成密钥时设置的口令；若私钥未设置口令，可以不创建这个 Secret（工作流会传入空值）。

> 已有的公钥决定了必须使用与之配对的私钥。如果私钥丢失，已安装的客户端将无法再收到更新；只能发布新版本并更换公钥（老客户端不会自动升级到新公钥）。

## 发布新版本

1. 同步升级五处版本号（`npm test` 中的版本一致性契约会校验）：
   - `package.json`
   - `package-lock.json`
   - `src-tauri/tauri.conf.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/Cargo.lock`
2. 提交后打标签并推送：

   ```bash
   git tag v0.2.2
   git push origin v0.2.2
   ```

3. `.github/workflows/release.yml` 会依次执行：
   - 校验两个签名 Secret 已配置；
   - 构建 macOS（aarch64 / x64）与 Windows（x64）；
   - 为每个平台生成更新包与 `.sig`，并合并上传 `latest.json`；
   - 发布前确认 `latest.json` 已附加到 Release，再转正 Draft。

   构建矩阵使用 `max-parallel: 1`，因为 `latest.json` 是「读取 → 合并 → 覆盖」的 Release 资产，并行上传会丢平台条目。

4. 发布后核对：

   ```bash
   curl -fsSL https://github.com/yourwayai/fox/releases/latest/download/latest.json
   ```

   应包含 `darwin-aarch64`、`darwin-x86_64`、`windows-x86_64` 三个平台，且 `version` 与标签一致。

> 如果构建日志出现 `The updater secret key ... does not match the public key`，说明 Secret 与 `tauri.conf.json` 中的公钥不配对。构建仍会成功，但客户端会拒绝该更新，必须修正 Secret。

> 手动触发 workflow（artifact-only）同样会经过签名密钥检查；没有私钥时请使用本地 `npm run tauri:build:unsigned`。

> 工作流会自动去掉私钥末尾的换行/CR（minisign 对行尾空白敏感，会报 `Invalid symbol 10`），并把规范化后的密钥文件路径传给 CLI。若预检仍失败，优先检查：Secret 是否为**私钥全文**（不是公钥、不是文件路径）、口令是否正确。

> 若预检报 `Invalid symbol 37`，说明 Secret 末尾混入了 `%`（常见于把 `%0A` 等 URL 编码换行一起粘贴）。请用 `gh secret set TAURI_SIGNING_PRIVATE_KEY < 私钥文件>` 重设，避免手工复制粘贴。

### 首次启用（bootstrap）

自动更新只对**包含 updater 代码的版本**生效。已经在使用的 `v0.2.1` 没有 updater，无法自动升级到 `v0.2.2`：

1. 手动安装一次 `v0.2.2`（第一个带 updater 的版本）。
2. 之后发布 `v0.2.3`，启动 `v0.2.2` 才能验证「发现新版本 → 下载 → 重启」链路。

## 本地打包

`bundle.createUpdaterArtifacts: true` 会让普通打包强制要求私钥。没有私钥时请使用：

```bash
npm run tauri:build:unsigned
```

需要本地验证真实签名产物时：

```bash
export TAURI_SIGNING_PRIVATE_KEY="$(cat /path/to/your.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="your-password"
npm run tauri:build
```

产物位于 `src-tauri/target/<target>/release/bundle/`：macOS 为 `Fox.app.tar.gz` + `.sig`，Windows 为 NSIS `*-setup.exe` + `.sig`。

## 验收自动更新

1. 安装**旧版本**（例如 `v0.2.1`），确认应用内版本为旧版本。
2. 发布一个更高的正式版本（非 prerelease）。
3. 启动旧版本，等待约 10 秒：
   - 正常情况下弹出「发现新版本」；
   - 离线、端点 404、`latest.json` 损坏时应当**完全静默**，不打扰阅读。
4. 点击「立即更新」，确认下载进度、安装与自动重启，重启后版本号已更新。
5. 若 macOS 更新后提示「已损坏」或「无法验证开发者」，执行：

   ```bash
   xattr -cr /Applications/Fox.app
   ```

## 设计约束

- 仅桌面生产构建检查更新（`import.meta.env.PROD` + `isTauriApp()`），Web 模式与 `tauri dev` 不检查，避免把开发构建替换掉。
- 检查失败只写 `console.debug`，不弹错误。
- 更新包由 updater 插件在安装前完成 minisign 校验；应用内不自行下载或执行任意文件。
- 预发布版本（tag 含 `-`）不会成为 GitHub 的 `latest`，稳定版客户端不会收到。
