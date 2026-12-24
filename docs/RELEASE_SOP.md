# Fox 发版 SOP（Release Standard Operating Procedure）

> 适用范围：通过 `v*` 标签触发 GitHub Actions，构建 macOS（Apple Silicon / Intel）与 Windows（x64）安装包，发布 GitHub Release，并生成 Tauri Updater 的 `latest.json`。
>
> 关联文档：[自动更新配置与发布指南](UPDATER.md) · [macOS 签名与公证指南](APPLE_NOTARIZATION.md)

---

## 0. 一次性准备（只做一次）

### 0.1 GitHub Secrets

仓库 **Settings → Secrets and variables → Actions** 中必须有：

| Secret | 内容 | 说明 |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | minisign **私钥全文** | 不是公钥、不是文件路径 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 私钥口令 | 无口令可不创建 |

推荐用 CLI 从文件设置，避免复制粘贴混入 `%` 或换行：

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo yourwayai/fox < ~/.tauri/fox.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo yourwayai/fox
```

检查名称（不显示值）：

```bash
gh secret list --repo yourwayai/fox
```

### 0.2 密钥纪律

- 私钥绝不能提交到仓库、Issue、日志或聊天记录。
- 仓库 `.gitignore` 已忽略 `*.key` / `*.pem`，但不要依赖它兜底。
- 私钥一旦丢失，已安装客户端将无法再收到更新；只能换新公钥并发布新版本（老客户端不会自动迁移）。
- 不要随意轮换密钥。确需轮换时，先评估老客户端升级路径。

### 0.3 分支与权限

- 发版提交必须落在 `main`，并先推送 `main` 再推标签。
- 确认 GitHub Actions 有 `contents: write` 权限（工作流已声明）。
- Apple 签名/公证是**可选**的；不配置时 macOS 产物为未签名，不影响自动更新。

---

## 1. 发版前检查（约 5 分钟）

- [ ] `git status` 干净，或只剩明确不提交的本地文件（如 `docs/TODO.md`、工具目录）。
- [ ] 本地 `main` 与 `origin/main` 同步。
- [ ] 最近一次 `CI - Quality & Build Verification` 通过。
- [ ] 两个签名 Secret 已存在。
- [ ] 已确定版本号（遵循 SemVer）：

| 变更类型 | 版本示例 |
| --- | --- |
| 修复 / 小改动 | `0.2.4` |
| 新功能 | `0.3.0` |
| 破坏性变更 | `1.0.0` |
| 预发布 | `0.3.0-beta.1`（不会成为 `latest`） |

- [ ] 保留**上一个正式版本**的安装包，用于发布后的自动更新验收。

> 版本号必须大于已安装版本，否则客户端不会提示更新。标签、`package.json`、`tauri.conf.json` 必须完全一致。

---

## 2. 同步升级 5 处版本号

以下脚本会同时更新 `package.json`、`package-lock.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`。把 `0.2.4` 换成目标版本：

```bash
node <<'NODE'
const fs = require('fs');
const version = '0.2.4';

let pkg = fs.readFileSync('package.json', 'utf8');
pkg = pkg.replace(/"version": "[^"]+"/, `"version": "${version}"`);
fs.writeFileSync('package.json', pkg);

const lockJson = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
lockJson.version = version;
if (lockJson.packages && lockJson.packages['']) lockJson.packages[''].version = version;
fs.writeFileSync('package-lock.json', JSON.stringify(lockJson, null, 2) + '\n');

let conf = fs.readFileSync('src-tauri/tauri.conf.json', 'utf8');
conf = conf.replace(/"version": "[^"]+"/, `"version": "${version}"`);
fs.writeFileSync('src-tauri/tauri.conf.json', conf);

let cargo = fs.readFileSync('src-tauri/Cargo.toml', 'utf8');
cargo = cargo.replace(/^version = "[^"]+"$/m, `version = "${version}"`);
fs.writeFileSync('src-tauri/Cargo.toml', cargo);

let cargoLock = fs.readFileSync('src-tauri/Cargo.lock', 'utf8');
cargoLock = cargoLock.replace(
  /(\[\[package\]\]\nname = "app"\nversion = ")[^"]+(")/,
  `$1${version}$2`
);
fs.writeFileSync('src-tauri/Cargo.lock', cargoLock);
NODE
```

核对五处：

```bash
node -e "const p=require('./package.json'),l=require('./package-lock.json'),t=require('./src-tauri/tauri.conf.json');console.log(p.version,l.version,l.packages[''].version,t.version)"
grep -n '^version = ' src-tauri/Cargo.toml | head -1
grep -A1 '^name = "app"' src-tauri/Cargo.lock
```

预期：全部为目标版本，且 `Cargo.lock` 中 `app` 的版本一致。

---

## 3. 本地自检（提交前）

```bash
npm test          # 30 项单元/契约用例，含版本一致性与发布工作流契约
npm run build     # TypeScript + 生产构建
```

如果本次改动了 Rust 后端：

```bash
npm run test:rust
npm run lint:rust
```

如果改动可能影响首屏体积：

```bash
npm run build:budget
```

> CI 还会运行 `npm audit --omit=dev`、浏览器 E2E 与 macOS 打包检查；本地通过不代表可以跳过 CI。
>
> **原生桌面 smoke 尚未自动化**：浏览器 E2E 不会执行 Tauri 权限、asset scope、系统钥匙串或 Rust IPC。发版前请按 [NATIVE_SMOKE_TEST.md](NATIVE_SMOKE_TEST.md) 人工执行 11 步流程（`node scripts/native-smoke.mjs prepare` 生成夹具）；CI 的 `tauri-package-check` 只运行 `bundle-check` 产物/契约检查，不能替代人工步骤。未执行时在发版记录中写明「原生 smoke 待验证」，不要把 Web E2E 通过写成桌面端全链路通过。

---

## 4. 提交并推送 `main`

只提交与本次发版相关的文件，避免把本地维护文件带进去：

```bash
git add package.json package-lock.json \
  src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock

git commit -m "chore(release): v0.2.4"
git push origin main
```

确认远端：

```bash
git log -1 --oneline
git status -sb
```

应为 `main...origin/main` 且无 ahead/behind。

---

## 5. 打标签并触发发布

```bash
git tag v0.2.4
git push origin v0.2.4
```

标签必须指向刚推送的 `main` 提交。**不要**在未推送的提交或脏工作区上打标签。

触发后：

```bash
gh run list --workflow "Release - Cross-Platform Build & Publish" --limit 3
gh run watch <run-id>
```

预期流水线：

1. `Test & Typecheck`：校验签名密钥、运行测试与前端构建；
2. `Create Draft Release`：创建或复用 Draft；
3. `build` 矩阵（**串行**）：
   - macOS Apple Silicon（aarch64）
   - macOS Intel（x64）
   - Windows（x64）
4. `Publish GitHub Release`：确认 `latest.json` 已附加后转正。

> 构建矩阵使用 `max-parallel: 1`，因为 `latest.json` 是读取-合并-覆盖的 Release 资产。完整发布通常需要 **20–30 分钟**。

---

## 6. 发布后核对

### 6.1 Release 状态与资产

```bash
gh release view v0.2.4 --repo yourwayai/fox
```

应看到：

- `Fox_0.2.4_aarch64.dmg` / `Fox_0.2.4_x64.dmg`
- `Fox_0.2.4_x64-setup.exe` / `Fox_0.2.4_x64_en-US.msi`
- `Fox_aarch64.app.tar.gz` + `.sig`
- `Fox_x64.app.tar.gz` + `.sig`
- `Fox_0.2.4_x64-setup.exe.sig` / `.msi.sig`
- `latest.json`

### 6.2 更新清单

```bash
curl -fsSL https://github.com/yourwayai/fox/releases/latest/download/latest.json \
  | python3 -m json.tool
```

确认：

- [ ] `version` 与标签一致；
- [ ] `platforms` 包含 `darwin-aarch64`、`darwin-x86_64`、`windows-x86_64`；
- [ ] 每个平台都有非空 `signature` 和可下载 `url`；
- [ ] `notes` 文案可接受（见 6.4）。

### 6.3 下载可用性

```bash
for u in \
  "https://github.com/yourwayai/fox/releases/download/v0.2.4/Fox_aarch64.app.tar.gz" \
  "https://github.com/yourwayai/fox/releases/download/v0.2.4/Fox_0.2.4_x64-setup.exe"; do
  curl -sIL -o /dev/null -w "%{http_code}  $u\n" "$u"
done
```

预期均为 `200`。

### 6.4 更新说明

弹窗中的说明来自 `latest.json` 的 `notes`，由 `release.yml` 中 `tauri-action` 的 `releaseBody` 生成。若需要本版本的具体变更摘要，在打标签前修改该字段并提交。

---

## 7. 自动更新验收（关键）

自动更新只对**包含 updater 的版本**生效：

- `v0.2.1` 及更早版本没有 updater，无法自动升级；
- `v0.2.2` 是第一个带 updater 的版本，需要手动安装一次；
- 之后 `v0.2.2 → v0.2.3` 已验证完整链路。

### 7.1 验收步骤

1. 安装**上一个正式版本**（例如当前发布 `0.2.4`，则安装 `0.2.3`）。
2. 启动应用，等待约 **10 秒**。
3. 应弹出「发现新版本 v0.2.4」：
   - 显示当前版本、发布日期与说明；
   - 点「立即更新」后显示下载进度；
   - 安装完成后自动重启。
4. 重启后核对版本：

```bash
defaults read /Applications/Fox.app/Contents/Info.plist CFBundleShortVersionString
```

预期为目标版本。

### 7.2 macOS 首次安装提示

未公证构建首次手动安装时，若提示“已损坏”：

```bash
xattr -cr /Applications/Fox.app
open /Applications/Fox.app
```

自动更新由 Rust 直接下载，不经过浏览器 quarantine，通常不再需要 `xattr`。

### 7.3 验收失败时

- 每次启动只检查一次；确认是**完全退出后重新打开**。
- 确认安装的是带 updater 的旧版本，而不是更早版本。
- 检查 `latest.json` 是否已指向新版本。
- 若弹窗显示错误，记录错误文本；常见原因见第 9 节。

---

## 8. 失败与回滚

### 8.1 标签已推，但尚未发布（仍在 Draft / 构建失败）

可以修好后重打同一个版本标签：

```bash
git push origin :refs/tags/v0.2.4
git tag -d v0.2.4

# 修复并推送 main 后
git tag v0.2.4
git push origin v0.2.4
```

Draft Release 会被复用。若需要清理：

```bash
gh release delete v0.2.4 --repo yourwayai/fox --yes
```

### 8.2 已经发布给用户

**绝对不要移动已发布的标签。** 直接发布补丁版本：

```bash
# 修复后升到 0.2.5，重新走第 2～5 节
```

### 8.3 常见失败对照

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY is not configured` | Secret 缺失 | 按 0.1 添加 |
| `Invalid symbol 37` | Secret 末尾混入 `%`（常见 `%0A`） | `gh secret set ... < 私钥文件` 重设 |
| `Invalid symbol 10` | Secret 末尾有换行 | 工作流已自动去除；仍失败则重设 |
| `Wrong password for that key` | 口令错误 | 修正 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` |
| `does not match the public key` | 私钥与 `tauri.conf.json` 公钥不配对 | 换回配对私钥；或换公钥并发布新版本 |
| `latest.json` 不存在 / 发布前校验失败 | 未生成签名或未上传 | 检查签名 Secret、构建日志与 `includeUpdaterJson` |
| macOS 提示“已损坏” | 未公证 + quarantine | `xattr -cr /Applications/Fox.app` |
| 应用无更新提示 | 旧版本无 updater / 未重启 / 版本未升高 | 对照 7.3 |

---

## 9. 发版记录（建议每次填写）

| 字段 | 内容 |
| --- | --- |
| 版本 | `v0.2.4` |
| 提交 | `04ca61d` |
| 发布日期 | `2026-12-19` |
| Release workflow | `<run URL>` |
| `latest.json` 版本 | `0.2.4` |
| macOS 更新验收 | ✅ / ❌ |
| Windows 更新验收 | ✅ / ❌ |
| 备注 | 变更摘要、已知问题 |

---

## 10. 一页检查清单

发版前：

- [ ] Secrets 存在且私钥与公钥配对
- [ ] `main` 干净、已同步、CI 绿色
- [ ] 5 处版本号一致
- [ ] `npm test` / `npm run build` 通过
- [ ] 已按 [NATIVE_SMOKE_TEST.md](NATIVE_SMOKE_TEST.md) 执行原生桌面 smoke（或明确标注「待原生验证」）
- [ ] 保留上一版安装包用于验收

发版：

- [ ] 提交并推送 `main`
- [ ] 打标签 `vX.Y.Z` 并推送
- [ ] workflow 全绿，`latest.json` 已附加
- [ ] Release 已转为正式（非 Draft / 非 prerelease）

发版后：

- [ ] `latest.json` 版本与平台正确
- [ ] 更新包 URL 返回 200
- [ ] 用上一版实际完成一次自动更新
- [ ] 填写发版记录
