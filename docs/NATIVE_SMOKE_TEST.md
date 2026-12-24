# Fox 原生桌面 Smoke Test

> 浏览器 E2E（`npm run e2e`）运行在 Chromium 中，不会执行 Tauri 权限、FS/asset scope、系统钥匙串或 Rust IPC 命令，因此**不能替代**原生桌面验收。
>
> 本流程对应 `docs/REPAIR_PLAYBOOK.md` 阶段 4；夹具脚本为 `scripts/native-smoke.mjs`。

## 1. 当前状态

- **自动化程度**：夹具生成/清理与 macOS 产物检查已自动化（`node scripts/native-smoke.mjs prepare|cleanup|bundle-check`，CI 的 `tauri-package-check` 会执行 `bundle-check`）；**交互式 11 步流程尚未自动化，发版前需人工执行一次**。
- **CI 已覆盖**：Rust 单元测试（8 项，含单文件读取、图片路径越界、写冲突与原子写）、capability 静态契约（无 `fs:*` 权限）、`Fox.app` 可执行文件与 `Info.plist` 标识检查。
- **asset scope**：`tauri.conf.json` 的 `assetProtocol.scope` 为空数组；只有 `resolve_markdown_asset` 校验通过后，Rust 才用 `allow_directory` 动态授权当前文档目录 / 工作区目录，不再使用 `$HOME/**/*` 全局范围（因此 `/tmp` 下的夹具图片也能正常加载）。
- **不在 CI 覆盖**：真实文件选择器、系统钥匙串读写/清除、asset protocol 实际加载、编辑保存后的磁盘持久化。

## 2. 夹具

```bash
node scripts/native-smoke.mjs prepare
```

在系统临时目录创建（不含真实个人文件、真实 API Key 或真实服务端点）：

```text
<tmp>/fox-native-smoke/
  root/
    sample.md              # 含 images/ok.png 与 ../outside/secret.png 引用
    images/ok.png          # 1x1 PNG，应正常显示
  outside/
    secret.png             # 越界图片，应显示「已拦截本地图片」占位
  workspace/
    README.md
    note.md
    ignored.txt            # 非 Markdown，不应出现在工作区索引
```

清理：`node scripts/native-smoke.mjs cleanup`。

## 3. 11 步人工流程

| # | 步骤 | 预期结果 | 结果 |
|---|---|---|---|
| 1 | 启动未签名或本地开发版 Fox（`npm run tauri:dev` 或已构建的 `Fox.app`） | 窗口正常打开，无崩溃 | ☐ |
| 2 | `Cmd/Ctrl+O` 打开 `<tmp>/fox-native-smoke/root/sample.md` | 文档内容与文件名显示 | ☐ |
| 3 | 检查 Markdown 渲染 | 标题、段落、任务列表正常 | ☐ |
| 4 | 检查 `images/ok.png` | 通过 Rust 授权目录校验后正常显示 | ☐ |
| 5 | 检查 `../outside/secret.png` | 显示「已拦截本地图片」占位，无网络请求、无 `<img>` | ☐ |
| 6 | 打开 `<tmp>/fox-native-smoke/workspace` 文件夹 | 只索引 `README.md`、`note.md`；不含 `ignored.txt` | ☐ |
| 7 | 进入编辑模式，追加一行并 `Cmd/Ctrl+S` 保存 | 显示保存成功提示 | ☐ |
| 8 | 重新打开 `sample.md`（最近文档或文件选择器） | 修改已持久化，内容哈希/mtime 正常 | ☐ |
| 9 | 设置中保存一个测试 Key | 设置页仅显示掩码；本地存储配置为 `[KEYCHAIN_SECURED]` 占位 | ☐ |
| 10 | 点击「更换密钥」清空并保存，退出并重启应用 | Key 为空，旧 Key 不会从钥匙串恢复 | ☐ |
| 11 | 退出应用并执行 `node scripts/native-smoke.mjs cleanup` | 临时目录已删除 | ☐ |

> 步骤 9–10 若在无系统凭据库的环境执行，记录为「钥匙串不可用，未验证」而不是通过。失败时只记录错误类别与步骤，不记录文件正文或密钥。

## 4. 构建产物检查（CI 同款）

```bash
node scripts/native-smoke.mjs bundle-check src-tauri/target/release/bundle/macos/Fox.app
```

检查项：`Fox.app/Contents/MacOS/Fox` 存在且可执行、`Info.plist` 含 `com.fox.reader`、capability 无 `fs:*` 权限、`read_markdown_file` / `resolve_markdown_asset` / `read_workspace_markdown_file` 已注册。

## 5. 记录

| 日期 | 版本 | 执行人 | 步骤 1–11 | 备注 |
|---|---|---|---|---|
| 2026-12-24 | 0.2.5（未签名本地构建） | AI Agent（仅自动部分） | 自动部分通过 | `bundle-check` 通过；`Fox.app` 启动 3 秒无崩溃后正常退出 |
| 2026-12-24 | 0.2.5（未签名本地构建） | 用户（本地真机） | ✅ 1–11 全部通过 | 原生桌面 smoke 人工验证通过 |
