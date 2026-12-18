# Fox 伴读工具 · 后续任务与演进清单 (Todo List)

> 基于《项目深度体检报告（Codebase Health Check）》与《[Fox_Markdown_AI_伴读工具项目规划书.md](Fox_Markdown_AI_伴读工具项目规划书.md)》系统梳理。

### 📌 总体推进看板

| 阶段 | 范围定位 | 任务数 | 完成度 | 当前状态 |
| :--- | :--- | :---: | :---: | :---: |
| **Phase A** | 生产可用与交付闭环（Task 1 ~ 4） | 4 / 4 | **100%** | ✅ **已全部完成** |
| **Phase B** | 安全加固与体验升级（Task 5 ~ 8） | 4 / 4 | **100%** | ✅ **已全部完成（Task 5 ~ Task 8）** |
| **Phase C** | 空间化组织与进阶演进（Task 9 ~ 11） | 3 / 3 | **100%** | ✅ **已全部完成（Task 9 ~ Task 11）** |
| **Phase D** | 发布验收、线上回归与用户验证（Task 12 ~ 15） | 3 / 4 | **75%** | 🚧 **进行中（Task 12 / 13 / 15 已完成，v0.2.1 已发布；仅剩 Task 14 外部用户访谈，待线上重新部署后招募）** |
| **Phase E** | 体检整改与质量门禁（Task 16 ~ 23） | 8 / 8 | **100%** | ✅ **已全部完成（P0 安全整改 + Task 18/19/20/21/22/23 已完成；Phase D 仅剩顺序 7 需外部条件）** |

> **基线实测（2026-12-18 复测，Task 15 布局修复后）**：`npm test` 27/27 通过（含 Bundle budget 单测 + CI 门禁契约 + P2 布局契约）· `npm run e2e` 8/8 通过（Playwright + 真实 Chromium：Mermaid 安全 / 外链图片拦截 / API Key 脱敏 / 工作区边界 / 编辑保存 / 窄分栏 Chat 顶栏 / 窄阅读区 Reader 顶栏 / 移动端单栏切换）· `cargo test` 6/6 通过（`test_keychain_lifecycle` 在无可用系统凭据库的环境自动跳过，如 Ubuntu CI 的 mock 后端；设置 `FOX_REQUIRE_KEYCHAIN_TEST=1` 可强制严格校验）· `cargo fmt --check` 0 差异 · `cargo clippy --all-targets -- -D warnings` 0 告警 · `npm run build` 成功（入口 `index` 105.4 KB gz / 首屏 JS 271.7 KB gz / 全部 JS 1681.7 KB gz，CI 内 `npm run build:budget` 通过）· `npm audit --omit=dev` **0 漏洞** · 本地 `npm run tauri build` 打包验证通过（跳过重复前端构建，`.app` + `.dmg` 产物存在）。

---

## 🎯 建议执行顺序（体检整改版 · 自上而下）

| 顺序 | 任务 | 优先级 | 预估 | 前置依赖 |
| :---: | :--- | :---: | :---: | :--- |
| **0** | ✅ **处理工作区未提交回退（Task 16/17 前置阻塞）** | **P0 · 阻塞** | 已完成 | — |
| 1 | ✅ Task 16 · 收紧 Mermaid 渲染安全边界 | P0 · 安全 | 已完成 | 顺序 0 |
| 2 | ✅ Task 17 · 防止 macOS 公证凭据进入日志 | P0 · 安全 | 已完成 | 顺序 0 |
| 3 | ✅ Task 18 · 修复依赖审计 high 漏洞 | P1 · 依赖 | 已完成 | 顺序 1（恢复 dompurify 依赖后） |
| 4 | ✅ Task 19 · 完整清理 IndexedDB 文档数据 | P1 · 隐私 | 已完成 | — |
| 5 | ✅ Task 20 · 防止外部编辑覆盖 | P1 · 数据可靠性 | 已完成 | — |
| 6 | ✅ Task 21 · 补齐 CI 质量与安全门禁 | P1 · 工程 | 已完成 | 顺序 1–5 |
| 7 | Task 14 · 规划书 9.4 用户验证访谈（**待线上重新部署 + 外部招募 5～10 名真实用户**） | 验收 | 3–5 天（外部） | 最新代码部署至线上 |
| 8 | ✅ Task 15 · P2 布局打磨与 v0.2.1 发布（**3 项布局已修复；v0.2.1 未签名发布，正式公证待 Apple 凭据**） | P2 | 1 天 | 顺序 7（仅正式公证部分） |
| 9 | ✅ Task 22 · 控制生产包体积 | P2 · 性能 | 已完成 | — |
| 10 | ✅ Task 23 · 更新文档与验收状态 | P2 · 文档 | 已完成 | 全部 |

**里程碑切分建议**：`v0.2.1` = 顺序 0 + 16 + 17 + 18 + 15；`v0.3.0` = 顺序 19 + 20 + 21 + 22。

---

## 阶段一：生产可用与交付闭环（Phase A · 高优先级）

聚焦于首发版本交付、基本操作流体验与安全红线守底。

- [x] **1. 生成并验证 macOS `.dmg` 生产级安装镜像**
  - **目标**：执行打包生成完整的 macOS 磁盘镜像（`.dmg`）与应用程序包（`.app`）。
  - **结果**：已通过 `hdiutil` 免权限脚本完成压制，生成标准 UDZO 镜像（10.85 MB），内置 `Applications` 拖拽软链，校验并通过挂载测试。产物位于 `/Users/milong/.cache/fox-target/release/bundle/dmg/Fox_0.1.0_aarch64.dmg`。
  - **涉及文件**：`scripts/make-dmg.mjs` · `package.json` (`npm run bundle:dmg`)

- [x] **2. 已保存 API Key 掩码呈现与脱敏（规划书 7.2 安全红线）**
  - **目标**：已保存的密钥不再在界面明文或完整展示，默认以 `sk-...****` 掩码方式占位呈现。
  - **结果**：实现已保存凭据自动掩码脱敏（`sk-••••••••1234`）与状态徽章（已就绪），仅点击“更换密钥”时解锁编辑，支持“取消更换”回退；新增隐私合规与未加密提示说明。
  - **涉及文件**：`src/components/SettingsModal.tsx`

- [x] **3. 伴读高频全局快捷键体系**
  - **目标**：建立桌面伴读常用的全键盘盲操支持。
  - **结果**：实现全局统一快捷键：`Cmd/Ctrl+O` 打开本地文件、`Cmd/Ctrl+B` 或 `Cmd/Ctrl+T` 快速切换大纲抽屉、`Cmd/Ctrl+,` 打开设置、`Cmd/Ctrl+L` 聚焦提问、`Enter / Cmd+Enter` 发送提问；实现 `Esc` 键层级防抖后退（设置弹窗 → 预览弹窗 → 域名确认 → 大纲抽屉 → 选区引用 → 失去焦点）。
  - **涉及文件**：`src/App.tsx` · `src/components/ChatPanel.tsx` · `src/components/MarkdownReader.tsx` · `src/store/useAppStore.ts`

- [x] **4. 完善 GitHub Actions CI 自动化流水线**
  - **目标**：在云端自动化校验代码质量。
  - **结果**：在 `.github/workflows/build.yml` 中接入自动化测试套件（`npm test`），覆盖全部 8 项关键自动化测试用例，并在推送到 `main` 分支或提交 Pull Request 时自动化运行测试及构建校验。
  - **涉及文件**：`.github/workflows/build.yml`

---

## 阶段二：安全加固与伴读体验升级（Phase B · 中优先级）

对应规划书 V0.2 阶段规划与隐私防探针增强。

- [x] **5. 远程外链图片懒加载确认闸门（规划书 4.2 / 7.2）**
  - **目标**：防范外部文档通过 Markdown 图片信标（Image Beacon）隐式探测用户 IP 与阅读行为。
  - **结果**：实现远程外链图片拦截确认闸门（`RemoteImageGate`）。对 `https://` / `http://` / `//` 外链图片默认禁止发出 HTTP 请求，展示防信标追踪防护卡片（显示图片描述与域名）；支持单次“加载此图”、“信任此域名”（自动放行该域名所有图片并持久化至设置）以及“全部放行”；在设置中心支持集中查看与一键解绑已信任域名；新增自动化安全断言测试网覆盖。
  - **涉及文件**：`src/utils/security.ts` · `src/components/RemoteImageGate.tsx` · `src/components/MarkdownReader.tsx` · `src/components/SettingsModal.tsx` · `src/services/storageService.ts` · `src/store/useAppStore.ts`

- [x] **6. 自定义划选伴读指令预设（Custom Prompt Actions）**
  - **目标**：允许用户在设置中自定义划词工具条的动作。
  - **结果**：设置中心全新升级三标签页布局（AI 模型与服务、划选指令预设、外观与隐私）。新增划选指令管理面板，支持：自由新增/编辑/删除自定义指令（支持标签、Prompt 模板、专属图标与显示开关）；提供内置指令开关与一键恢复默认；提供“翻译”、“要点”、“润色”等常用指令一键添加灵感卡片；划选浮动工具栏支持动态自适应渲染与流式问答触发；自动化测试网扩展至 10 项全过。
  - **涉及文件**：`src/types/index.ts` · `src/utils/contextExtractor.ts` · `src/services/storageService.ts` · `src/store/useAppStore.ts` · `src/components/MarkdownReader.tsx` · `src/components/SettingsModal.tsx`

- [x] **7. 桌面端系统原生 Keychain / 凭据库密钥托管（规划书 7.2 安全红线）**
  - **目标**：Tauri 原生底座接入系统级安全凭据库（macOS Keychain / Windows Credential Manager）。
  - **结果**：
    - 在 Rust 后端（`src-tauri`）接入 `keyring` 凭据库，注册 `save_credential`、`get_credential`、`delete_credential`、`is_keychain_available` 原生系统调用命令，并通过 `cargo test` 验证密钥生命周期闭环。
    - 前端封装 `tauriBridge.ts` 提供完善的凭据读写与 Web 优雅降级能力。
    - `StorageService` 与 `useAppStore` 联动：桌面模式下 API Key 真正脱离网页存储层写入系统 Keychain，向浏览器/磁盘存储（localStorage / IndexedDB）写入 `[KEYCHAIN_SECURED]` 占位标记；启动时自动水合解密；自动平滑迁移存量明文 Key；删除配置时同步从 Keychain 抹除。
    - `SettingsModal` 区分展示“钥匙串保护 (macOS Keychain)”与“本地沙箱 (Web 模式)”徽章及安全透明度说明。
    - 自动化测试套件扩充至 11 项并全数通过。
  - **涉及文件**：`src-tauri/Cargo.toml` · `src-tauri/src/lib.rs` · `src/utils/tauriBridge.ts` · `src/services/storageService.ts` · `src/services/aiService.ts` · `src/store/useAppStore.ts` · `src/components/SettingsModal.tsx` · `scripts/run-tests.mjs`

- [x] **8. GitHub Actions 多平台自动发版（Release Workflow）**
  - **目标**：在打 Git Tag（如 `v0.1.0`）时，通过 GitHub Actions 自动交叉编译生成 macOS (`.dmg`) 与 Windows (`.msi` / `.exe`) 安装包并发布到 GitHub Releases。
  - **结果**：
    - 新增 [.github/workflows/release.yml](../.github/workflows/release.yml) 完整发版流水线：推送 `v*` 标签或手动触发 `workflow_dispatch` 自动运行。
    - 采用四阶段流水线：`verify`（12 项自动化测试 + TypeScript 构建校验）→ `create-release`（预建单一 Draft Release 防多平台并行竞态）→ `build`（并行构建 macOS Apple Silicon `aarch64` `.dmg`、macOS Intel `x64` `.dmg` 与 Windows `x64` `.msi`/`.exe`，并自动上传至 Release 及 Actions 产物）→ `publish-release`（全平台成功后自动转正发布）。
    - 优化 [scripts/make-dmg.mjs](../scripts/make-dmg.mjs) 动态读取 `package.json` 版本号；自动化测试网新增 **Test 12** 校验跨清单版本一致性与发版流水线配置（12/12 全通过）。
  - **涉及文件**：`.github/workflows/release.yml` · `scripts/make-dmg.mjs` · `scripts/run-tests.mjs`

---

## 阶段三：空间化组织与进阶演进（Phase C · 候选演进）

对应规划书 V0.3 / V1.0 远期规划。

- [x] **9. 本地文件夹 / 知识库工作区浏览（Workspace Folder）**
  - **目标**：支持“打开文件夹”，在左侧侧边栏或大纲抽屉以树形结构列出目录内所有 Markdown 文件，支持一键切换。
  - **结果**：
    - 在 Rust 后端（`src-tauri/src/lib.rs`）新增 `scan_workspace_markdown` 与 `read_workspace_markdown_file` 原生命令：自动过滤 `.git`/`node_modules`/`target` 等目录与非 Markdown 文件，防符号链接环路与路径越界（`canonicalize` + `starts_with` 校验），并通过 `cargo test` 单元测试验证。
    - 前端新增 `src/utils/workspaceTree.ts` 纯函数树构建/过滤/祖先目录定位工具与 `src/components/WorkspaceSidebar.tsx` 可折叠左侧工作区侧边栏：支持文件过滤、全部展开/折叠、自动定位并展开当前文档所在目录、阅读进度指示、一键切换文档与保留独立会话历史，同时适配 Web 端 `webkitdirectory` 文件夹选择。
    - 接入全局快捷键 `Cmd/Ctrl + Shift + O`（打开文件夹）与 `Cmd/Ctrl + Shift + E`（展开/收起工作区侧边栏），桌面端自动记忆并恢复上次工作区路径。
    - 自动化测试网扩展至 14 项全通过。
  - **涉及文件**：`src-tauri/src/lib.rs` · `src/types/index.ts` · `src/utils/workspaceTree.ts` · `src/utils/contextExtractor.ts` · `src/utils/tauriBridge.ts` · `src/services/storageService.ts` · `src/store/useAppStore.ts` · `src/components/WorkspaceSidebar.tsx` · `src/components/MarkdownReader.tsx` · `src/components/ChatPanel.tsx` · `src/App.tsx` · `scripts/run-tests.mjs`
- [x] **10. 双向轻量编辑与 AI 修改建议采纳**
  - **目标**：在坚持默认“只读沙箱”的前提下，提供可选的编辑开关；AI 提供改进意见时支持可视化差异（Diff）并一键 Patch 回源文件。
  - **结果**：
    - 在坚持默认 **只读沙箱** 的前提下，于阅读器顶栏新增可选「只读 / 编辑」模式切换开关，提供纯源码与双栏实时预览编辑模式（支持 `Tab` 缩进、`Cmd/Ctrl+S` 保存与导出 `.md`）。
    - 新增 `src/utils/markdownPatch.ts` 差异对比与锚点对齐引擎：支持将浏览选区渲染文本反向对齐回原始 Markdown 语法行（含加粗/链接/标题等格式容错）、从 AI 回复提取 ```markdown 建议块、计算合并与双栏 LCS 行级 Diff 并精准应用 Patch。
    - 新增 `src/components/DiffPatchModal.tsx` 可视化差异确认弹窗（支持合并视图/双栏对照、原文区间或全文替换切换、微调建议内容、放入编辑草稿或一键 Patch 写回源文件，并支持写回后一键撤销上次 Patch）。
    - 在 Rust 后端（`src-tauri/src/lib.rs`）新增 `write_markdown_file` 安全写回命令（校验常规 Markdown 文件与 10 MB 大小上限），并通过 `cargo test` 验证；前端测试套件扩充至 16 项全通过。
  - **涉及文件**：`src-tauri/src/lib.rs` · `src/utils/markdownPatch.ts` · `src/utils/tauriBridge.ts` · `src/store/useAppStore.ts` · `src/components/DiffPatchModal.tsx` · `src/components/MarkdownReader.tsx` · `src/components/ChatPanel.tsx` · `src/App.tsx` · `scripts/run-tests.mjs`
- [x] **11. 苹果开发者签名与公证（Apple Developer Notarization）**
  - **目标**：配置正式的 Apple 开发者证书与 `notarytool` 自动化公证，消除 macOS 第三方软件安全拦截。
  - **结果**：
    - 在 `src-tauri/tauri.conf.json` 与 `src-tauri/Entitlements.plist` 中配置 `bundle.macOS`（启用 `hardenedRuntime: true`、`minimumSystemVersion: "10.15"` 与 `Entitlements.plist`），并通过 `plutil -lint` 校验。
    - 新增 `scripts/notarize-macos.mjs`（`npm run notarize:macos`）与升级 `scripts/make-dmg.mjs`：支持本地 Developer ID 深层签名、`xcrun notarytool submit --wait` 公证、`xcrun stapler staple` 装订与 `spctl` Gatekeeper 验证（提供 `--dry-run` 与 `--verify-only` 模式）。
    - 在 `.github/workflows/release.yml` 集成苹果证书导入、App Store Connect API Key（`.p8`）或 Apple ID 双模式 `notarytool` 公证及产物 Gatekeeper 校验，并在未配置 Secrets 时自动优雅降级为未签名构建。
    - 新增 [APPLE_NOTARIZATION.md](APPLE_NOTARIZATION.md) 完整配置指南，并在自动化测试网新增 **Test 17** 校验签名与公证配置契约。
  - **涉及文件**：`src-tauri/tauri.conf.json` · `src-tauri/Entitlements.plist` · `scripts/notarize-macos.mjs` · `scripts/make-dmg.mjs` · `package.json` · `.github/workflows/release.yml` · `docs/APPLE_NOTARIZATION.md` · `scripts/run-tests.mjs`

---

## 阶段四：发布验收、线上回归与用户验证（Phase D · 持续进行）

对应规划书第九章验收标准（9.1～9.4）与 `v0.2.0` 发布后实测打磨。

> 注：Task 14、Task 15 已按体检建议并入阶段五执行顺序（分别为顺序 7、顺序 8），此处保留原始记录，勾选状态以阶段五为准。

> **Phase E 收口状态（2026-12-17）**：阶段五 Item 0 与 Task 16～23 已全部完成（看板 Phase E **8/8 · 100%**）；文档已与当前 27/27 + E2E 8/8 + Rust 6/6 基线对齐。顺序 8（Task 15）的 3 项 P2 布局已修复并回归，并于 2026-12-18 发布 `v0.2.1`（未签名，正式公证待 Apple Developer 凭据）。Phase D 仅剩顺序 7（Task 14 · 9.4 用户验证）：需先将最新 `dist/` 重新部署至 `https://foxai.app.tc/`（当前线上构建仍为 Task 15 之前的版本），再由站点管理员招募 5～10 名真实用户开展访谈。

- [x] **12. Fox `v0.2.0` 多平台正式发布与线上回归测试（规划书 9.1～9.3）**
  - **目标**：完成包含 Phase C 全部特性的 `v0.2.0` 正式发版，并对线上 Web 部署（`https://foxai.app.tc/`）与安装包开展端到端及安全红线回归。
  - **结果**：
    - 版本号统一升级至 `0.2.0`（`bd1120a`）并修复无 Apple 证书时 CI 打包失败问题（`b8d4d5e`）；GitHub Release `v0.2.0` 已正式发布（6 个 macOS/Windows 安装产物探测均返回 HTTP 200）。
    - 在真实浏览器完成 `https://foxai.app.tc/` 回归：验证 KaTeX、Mermaid、大纲跳转、正文搜索、选区指令与发送预览、持久化恢复、API Key 脱敏、首次外发域名确认、401 鉴权错误提示、`RemoteImageGate` 图片信标拦截及 XSS/`javascript:` 防护，零控制台报错；记录 5 项视觉/布局发现。
  - **涉及文件**：`.github/workflows/release.yml` · `docs/REGRESSION_TEST_REPORT_v0.2.0.md`

- [x] **13. 线上回归 P1 视觉与交互缺陷修复**
  - **目标**：在邀请外部用户验证前，优先修复回归测试中发现的 2 项 P1 体验问题。
  - **结果**：
    - 修复浅色模式下高亮代码块非 token 文字对比度极低问题（`CodeBlock.tsx` 补充 `text-neutral-200`）。
    - 修复划选浮动工具条文字竖向折行及右边界裁切问题：拆分 `-translate-x-1/2` 与 `.fox-pop-in` 动画层，在 `contextExtractor.ts` 新增 `clampFloatingToolbarX` 视口边界钳制，统一为 `MarkdownReader` 与 `ChatPanel` 浮动工具条增加 `w-max` 与 `whitespace-nowrap`。
    - 自动化测试套件扩展至 **Test 18**（18/18 全通过）并经 `vite preview` 真实浏览器截图复核后推送至 `origin/main`（`8858107`）。
  - **涉及文件**：`src/components/CodeBlock.tsx` · `src/utils/contextExtractor.ts` · `src/components/MarkdownReader.tsx` · `src/components/ChatPanel.tsx` · `scripts/run-tests.mjs`

- [ ] **14. 规划书 9.4 节「用户验证」实地访谈与反馈汇总**
  - **目标**：邀请 5～10 名目标用户完成真实阅读任务，通过访谈与零遥测自愿问卷验证核心伴读价值与 Fox 动效接受度。
  - **当前进展**：
    - ✅ 已交付完整执行方案与材料：[USER_VALIDATION_9.4.md](USER_VALIDATION_9.4.md)（招募画像配比、5 步任务卡、观察记录表、6 维自愿问卷及验收门槛）与标准化测试样本 [USER_VALIDATION_SAMPLE.md](USER_VALIDATION_SAMPLE.md)（`791a86a`）；测试版本与 5.2 节准备状态已更新至 `v0.2.1`。
    - ✅ 内部预演（2026-12-18，非外部用户数据）：用生产构建 `dist/` + 真实 Chromium 在 `1440×900` 与 `390×844` 加载 [USER_VALIDATION_SAMPLE.md](USER_VALIDATION_SAMPLE.md) 走查通过 —— KaTeX 8 节点、Mermaid 1 SVG、代码 token 最低对比度 6.37:1、外链图片 0 次请求、划选工具条 6 按钮单行（467×38 在视口内）、390px 单栏 Tab 与按钮 26px 单行，0 `pageerror` / 0 外部请求（详见回归报告 6.3）。
    - ⏳ **待办（2026-12-18 核对，两项均需外部条件）**：
      1. **线上重新部署**：`https://foxai.app.tc/` 当前入口构建为 `index-Weh8C1lO.js`（含 Task 22 vendor 拆包，但缺少 Task 15 的 `data-fox-mobile-pane` / `fox-chat-header` / `fox-reader-header` 标记），落后于 `main`；本机可用的 AWS 账号（`357568621058`）下没有 Amplify App / CloudFront 分发，无法代为部署。需站点管理员将最新 `dist/`（或连接仓库自动构建）重新部署至 Amplify 后再邀请用户。
      2. **真实用户访谈**：招募 5～10 名覆盖开发者 / 学生 / 知识工作者的真实受测者，使用 [USER_VALIDATION_SAMPLE.md](USER_VALIDATION_SAMPLE.md) 完成任务卡并填写 6 维评分与访谈记录（验收门槛见 [USER_VALIDATION_9.4.md](USER_VALIDATION_9.4.md) 第 5 节）；**未代填任何虚构用户数据**。
  - **涉及文件**：`docs/USER_VALIDATION_9.4.md` · `docs/USER_VALIDATION_SAMPLE.md` · `docs/REGRESSION_TEST_REPORT_v0.2.0.md`

- [x] **15. 线上回归 P2 布局打磨与正式签名发布（v0.2.1 候选 · 已完成 2026-12-18）**
  - **目标**：解决回归测试中发现的 3 项中低优先级窄屏布局问题，并补齐 macOS 正式公证凭据。
  - **待办清单**：
    - [x] 优化 `ChatPanel` 顶栏在生成对话出现「导出」「清空」图标后与 `FoxMascot` / 模型胶囊的重叠问题（`src/components/ChatPanel.tsx`）。
    - [x] 优化「工作区侧边栏 + 双栏编辑预览」同时展开时 `MarkdownReader` 顶栏 `编辑中` 与 `工作区` 按钮的微重叠（`src/components/MarkdownReader.tsx`）。
    - [x] 改善 `390×844` 移动端窄屏体验（`<768px` 单栏 Tab 切换 + `RemoteImageGate` 按钮 `flex-wrap`）。
    - [x] 发布 `v0.2.1`：版本号统一升级至 `0.2.1`（`package.json` / `package-lock.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json`，提交 `8a46115`），推送 `v0.2.1` tag 触发 Release 流水线并成功发布（run `50217450726`）：6 个产物均已上传（`Fox_0.2.1_aarch64.dmg` · `Fox_0.2.1_x64.dmg` · `Fox_0.2.1_x64-setup.exe` · `Fox_0.2.1_x64_en-US.msi` · `Fox_aarch64.app.tar.gz` · `Fox_x64.app.tar.gz`）；`main` 的 CI 四门禁同步全绿（run `50217447683`）。
    - [ ] （可选 / 外部依赖）按 [APPLE_NOTARIZATION.md](APPLE_NOTARIZATION.md) 在 GitHub Repository Secrets 配置 Apple Developer ID 证书与 App Store Connect API Key，发布免 `xattr` 命令提示的正式公证版 macOS 安装包 — 2026-12-18 核对：仓库 Secrets 未配置 Apple 凭据，本机 `security find-identity` 亦无 Developer ID 身份，`v0.2.1` 按流水线降级策略输出未签名产物并附带 `xattr` 提示（与 `v0.2.0` 一致）。

---

## 阶段五：体检整改与质量门禁（Phase E · 进行中）

基于本次项目体检报告，按 **P0 安全 → P1 依赖/数据/工程 → P2 性能/文档** 的顺序推进。每项任务完成后需补充自动化测试与回归记录，并回填本清单勾选状态。

### ✅ 0. 前置阻塞 · 处理工作区未提交回退（P0 · 已完成 2026-12-17）
- **现状**：`HEAD = df3f782`（已推送 `origin/main`），工作区 12 个文件曾被整体还原至 `5608f76`（`+49 / -733`）。`df3f782` 中的两项 P0 安全整改原本只存在于 git 历史，磁盘代码与 `dist` 均为回退后版本。
- **待办清单**：
  - [x] 确认回退意图：判定为需恢复 `df3f782` 的安全整改（先备份本次重排的 `docs/TODO.md` 到 `/tmp/fox-TODO-new.md`）。
  - [x] 从 `HEAD` 恢复 11 个代码/配置/脚本文件（保留重排后的 `docs/TODO.md` 并合并结果）；未跟踪的 `paseo.json`（3 字节 `{}`）保持未动，待用户确认后清理。
  - [x] 逐项复核：`MermaidBlock.tsx` 为 `securityLevel: 'strict'` 且经 `sanitizeMermaidSvg` 清洗；`tauri.conf.json` 的 `csp` 已配置最小策略、`assetProtocol.scope` 收窄为 `["$HOME/**/*"]`；`notarize-macos.mjs` 含凭据脱敏；`dompurify` 回到 `package.json`。
  - [x] 重跑 `npm test`（20/20，含新增 Mermaid 安全与公证脱敏用例）与 `npm run build`，确认全绿。
- **结果**：`git status` 仅剩 `docs/TODO.md` 与 `scripts/mermaid-security-check.ts`（浏览器用例修复）两项改动。
- **涉及文件**：`.github/workflows/release.yml` · `docs/APPLE_NOTARIZATION.md` · `docs/TODO.md` · `package.json` · `package-lock.json` · `scripts/notarize-macos.mjs` · `scripts/run-tests.mjs` · `src/components/MermaidBlock.tsx` · `src/utils/mermaidSecurity.ts` · `src-tauri/tauri.conf.json`

### ✅ 1. 收紧 Mermaid 渲染安全边界（P0 · 安全 · 原 Task 16 · 已完成 2026-12-17）
- **目标**：避免恶意 Markdown 或 AI 回复借 Mermaid 图表执行危险链接、事件回调或 SVG 注入。
- **待办清单**：
  - [x] `src/components/MermaidBlock.tsx` 的 `securityLevel` 改为 `'strict'`，渲染结果统一经 `sanitizeMermaidSvg` 后再写入 DOM，不再直接写入原始 svg。
  - [x] 复核 `src/utils/mermaidSecurity.ts`：DOMPurify `USE_PROFILES: { svg: true }` + 禁止 `foreignObject` / `script` / `iframe` / `object` / `embed` / `image`；经 CSSOM 归一化后剥离外链 `url()` / `image()` / `image-set()`（含转义与嵌套函数）；非 `<a>` 的 `href` 仅允许 `#` 本地引用；事件属性与 `javascript:`/`vbscript:`/`data:` 协议被移除。
  - [x] 收紧 `src-tauri/tauri.conf.json`：`app.security.csp` 与 `devCsp` 已配置（`default-src 'self'`；`object-src 'none'`；`frame-src 'none'`；`frame-ancestors 'none'`；`connect-src` 放行 `ipc:` 与 http/https 模型端点；dev 额外放行 `ws://localhost:5173`），`assetProtocol.scope` 从 `["**"]` 收窄至 `["$HOME/**/*"]`。
  - [x] 修复浏览器回归页 `scripts/mermaid-security-check.html`：原 `style A fill:url(...)` 载荷在 Mermaid 12 中无法解析（测试假失败），改用 `%%{init: {"themeCSS": "... url(https://tracker.example/pixel.svg) ..."}}%%` 载荷并断言原始 SVG 确实包含该外链，再验证清洗后移除；其余 3 类载荷（`click` 危险链接、HTML label、原始 SVG）保持。
  - [x] `scripts/run-tests.mjs` 保留安全清洗函数与配置契约断言（Test 19，无需浏览器）。
- **验证结果**：`npm test` 20/20 通过；headless Chrome 运行 `scripts/mermaid-security-check.html` **4/4 通过**（Strict click / HTML label / CSS themeCSS 信标 / 原始 SVG 注入）；`npm run build` 通过。
- **涉及文件**：`src/components/MermaidBlock.tsx` · `src/utils/mermaidSecurity.ts` · `src-tauri/tauri.conf.json` · `scripts/mermaid-security-check.html` · `scripts/mermaid-security-check.ts` · `scripts/run-tests.mjs`

### ✅ 2. 防止 macOS 公证凭据进入日志（P0 · 安全 · 原 Task 17 · 已完成 2026-12-17）
- **目标**：确保 Apple 专用密码、API 凭据和其他认证参数不会出现在终端或 CI 日志中。
- **待办清单**：
  - [x] `scripts/notarize-macos.mjs` 以参数数组 `spawnSync` 调用子进程；`renderCommandLog` / `redactCommandArgs` 对 `--password` / `--key` / `--key-id` / `--issuer` / `--apple-id` / `--team-id` / `--keychain-profile` 等敏感参数值统一渲染为 `[REDACTED]`。
  - [x] 认证优先级：`APPLE_NOTARY_PROFILE` → App Store Connect API Key → Apple ID + App 专用密码；显式拒绝误用 `@env:` / `@keychain:` 引用。
  - [x] 子进程 stdout/stderr 与异常消息均经 `redactSensitiveText` 处理，仅输出退出状态与已脱敏文本。
  - [x] `.github/workflows/release.yml` 通过 step outputs 仅将命中的一种凭据组合注入构建步骤。
  - [x] 增加脚本测试（Test 20），断言认证值不出现在命令渲染输出、stdout、stderr 中。
- **验证结果**：`npm test` 20/20 通过；本地 `APPLE_ID=notary@example.com APPLE_PASSWORD=super-secret-app-password-123 APPLE_TEAM_ID=TEAMID9999 npm run notarize:macos -- --dry-run` 日志中凭据原文出现次数为 0，命令渲染为 `--apple-id [REDACTED] --password [REDACTED] --team-id [REDACTED]`。
- **涉及文件**：`scripts/notarize-macos.mjs` · `.github/workflows/release.yml` · `scripts/run-tests.mjs`

### ✅ 3. 修复依赖审计 high 漏洞（P1 · 依赖安全 · 原 Task 18 · 已完成 2026-12-17）
- **目标**：消除生产依赖树中的 DOMPurify high 漏洞，并处理嵌套 KaTeX 低危告警。
- **待办清单**：
  - [x] 将 `dompurify` 由 `3.4.18` 升级至 `3.5.1`，消除 GHSA-hrxw-jjj6-2g2j（high）。
  - [x] 在 `package.json` 增加 `"overrides": { "katex": "$katex" }`，将 `rehype-katex@7.0.1`、`micromark-extension-math@3.1.0`、`mermaid@12.3.0` 嵌套的 `katex` 统一去重提升至顶层 `0.19.1`；未发现与 `rehype-katex@7` / `remark-math@6` / `mermaid@12` 的兼容性问题。
  - [x] 未使用 `npm audit fix --force`（避免 `rehype-katex` 被降级到 1.2.0）。
  - [x] 重跑 `npm audit --omit=dev --audit-level=high`（**0 漏洞**）、`npm test`（20/20）、`npm run build`（通过），并用 headless Chrome 冒烟 KaTeX 行内/块级/矩阵公式（`display=1 inline=3 errors=0`）与 Mermaid 安全回归页（4/4 通过）。
- **验收结果**：生产依赖审计 **0 漏洞**（原 1 high + 4 low 全部清零）；依赖树中 `dompurify@3.5.1`、`katex@0.19.1` 全量去重；公式与图表渲染正常。
- **涉及文件**：`package.json` · `package-lock.json`

### 4. ✅ 完整清理 IndexedDB 文档数据（P1 · 隐私与数据可靠性 · 原 Task 19）— 已完成
- **发现并修复的隐藏缺陷**：`documents` store 以 `keyPath: 'id'` 创建，但原写入用 out-of-line key 调用 `store.put(value, key)`，IndexedDB 直接抛 `DataError`（被 `catch` 吞掉）→ 最近文档列表、正文、消息、位置、哈希**从未真正写入 IndexedDB**。已统一改为内联 key 的 `{ id, value }` 记录（`getRecentDocs` 兼容读取旧的裸数组）。
- **已完成清单**：
  - [x] `IndexedDBAdapter.removeRecentDoc()` 在移除最近列表条目的同时，在同一删除流程中清除 `content_<id>`、`messages[id]`、`positions[id]`、`preferences['hash_<id>']`（`deleteDocumentRecords()`）。
  - [x] 对齐 `StorageService` / `localStorageAdapter` / `indexedDBAdapter` 删除语义：`StorageService.removeRecentDoc()` 清理内存缓存并同步调用两个适配器（localStorage 与 IndexedDB）。
  - [x] 新增真实 IndexedDB 测试（`fake-indexeddb` 驱动 `IndexedDBAdapter`）：写入 → 读回 → 删除 → 断言所有关联记录消失，且其它文档不受影响；另验证 `StorageService` 层的内存缓存与 localStorage 键清理。
  - [x] 启动时一次性清理：新增 `IndexedDBAdapter.pruneOrphanedDocumentData()`（扫描 messages / positions / documents / preferences 中不属于最近列表的文档记录并删除，幂等），在 `StorageService.initAsyncStorage()` 启动流程中调用。
  - [x] 真实 Chromium 冒烟：dev server + headless Chrome 验证 `saveRecentDoc → getDocContent → removeRecentDoc → getDocContent === null`。
- **验证数据**：`npm test` **22/22** 通过（其中 IndexedDB 相关 2 个新用例）；`tsc -b` 0 错误；`npm run build` 成功。
- **预估**：0.5–1 天　**依赖**：无
- **涉及文件**：`src/services/storage/indexedDBAdapter.ts` · `src/services/storageService.ts` · `scripts/run-tests.mjs` · `package.json`（新增 devDependency `fake-indexeddb`）

### 5. ✅ 防止外部编辑覆盖（P1 · 数据可靠性 · 原 Task 20）— 已完成
- **目标**：Fox 写回 Markdown 前检测源文件是否已被其他程序修改，避免静默覆盖用户内容。
- **已完成清单**：
  - [x] 打开文件时记录内容指纹与文件修改时间：Rust `read_workspace_markdown_file` 返回 `content_hash`（FNV-1a 64-bit，与前端 `fnv1a64Hex` 逐字节一致）与 `modified_ms`；前端 `openMarkdownFileNative` / `readMarkdownFileFromPath` 通过 `fs.stat` 补 mtime 并用 `fnv1a64Hex` 计算指纹（capability 增加 `fs:allow-stat`）。`ActiveDocument` 新增 `fileContentHash` / `fileModifiedMs` 随打开、保存、重载、合并持续更新。
  - [x] 写回前重新检查文件状态：`write_markdown_file(file_path, content, expected_hash?, expected_modified_ms?, force_write?)` 若哈希或 mtime 不一致且未强制写入，返回 `WriteMarkdownResult { ok: false, conflict: WriteConflictError{ kind: "externalModification", currentContent, ... } }`，绝不覆盖磁盘。
  - [x] 冲突时中止自动覆盖并三选一：`MarkdownReader` 顶部琥珀色横幅（`role="alert"`）提供 **覆盖**（`forceWrite: true` 重写并刷新指纹/mtime）、**重新载入**（放弃本地修改、载入磁盘最新内容并同步指纹/mtime）、**合并**（以磁盘内容为基准保留双方新增行，进入编辑草稿供人工检查后再保存；合并后跟踪状态指向实际磁盘指纹，后续保存不再冲突）。Patch 弹窗遇到冲突会关闭弹窗让位给横幅。
  - [x] `write_markdown_file` 改为 `atomic_write_file`：同目录临时文件 `.{name}.fox-tmp-{pid}-{nanos}` → `write_all` → `sync_all` → 复制原文件权限 → `fs::rename` 原子替换；任一步失败删除临时文件，原文件保持完整。
  - [x] Patch 撤销保持可用：冲突来自 Patch 时记录 `fromPatch`，强制覆盖后仍写入 `lastPrePatchSnapshot`，「撤销上次 Patch」可恢复补丁前内容。
  - [x] 测试：Rust 新增 `test_write_detects_external_modification`（外部修改返回冲突且磁盘内容不变、`forceWrite` 成功且无临时文件残留、匹配哈希可正常写）、`test_save_failure_keeps_original_and_leaves_no_temp`（rename 失败/目录不存在/文件缺失时原文件完好、无临时文件）、`test_interrupted_write_never_leaves_half_written_file`（残留临时文件不影响目标文件完整性）、`test_atomic_write_replaces_content_and_cleans_temp`；前端新增 2 个用例通过真实 store + 真实 bridge 驱动 fake Tauri invoke 走完「外部修改 → 拒绝写入 → 重新载入 / 覆盖 / 合并 → 补丁撤销 → 保存失败」全链路，并校验 JS/Rust 指纹已知答案一致与源码契约（临时文件、rename、cleanup、三选一 UI）。
- **验收结果**：外部修改场景磁盘内容零丢失；写入中断/失败不产生半截文件且无临时文件残留；`npm test` **24/24**、`cargo test` **6/6**、`tsc -b` 0 错误、`npm run build` 成功。
- **预估**：1–2 天　**依赖**：无
- **涉及文件**：`src-tauri/src/lib.rs` · `src-tauri/capabilities/default.json` · `src/utils/tauriBridge.ts` · `src/types/index.ts` · `src/store/useAppStore.ts` · `src/components/MarkdownReader.tsx` · `src/components/DiffPatchModal.tsx` · `src/App.tsx` · `scripts/run-tests.mjs`

### ✅ 6. 补齐 CI 质量与安全门禁（P1 · 工程质量 · 原 Task 21 · 已完成 2026-12-17）
- **目标**：在合并和发布前自动验证 Rust 后端、依赖安全和桌面构建，而不是只验证前端。
- **已完成清单**：
  - [x] `.github/workflows/build.yml` 重写为 4 个并行 job（`frontend` / `rust` / `e2e` / `tauri-package-check`），`push: main` 与 `pull_request: main` 均由全套门禁触发；新增 `concurrency` 同分支取消旧运行、`permissions: contents: read` 最小权限；刻意不使用 `continue-on-error` 或 `if: always()`，任一步失败即阻断合并。
  - [x] `frontend` job：`npm ci` → `npm audit --omit=dev --audit-level=high`（阻断门禁）→ `npm test` → `npm run build`。
  - [x] `rust` job：安装 Tauri Linux 系统依赖（`libwebkit2gtk-4.1-dev`、`libsoup-3.0-dev`、`libappindicator3-dev`、`librsvg2-dev`、`patchelf`、`libgtk-3-dev`），执行 `cargo fmt --check` → `cargo clippy --all-targets -- -D warnings` → `cargo test`。
  - [x] 新增 `src-tauri/rust-toolchain.toml`（`channel = "stable"`、`components = ["rustfmt", "clippy"]`）固定工具链并补齐组件；新增 `src-tauri/rustfmt.toml`（`tab_spaces = 2`、`max_width = 120`），对 `src-tauri/src/lib.rs` 仅做格式化（无逻辑变更）。本地存量 clippy 告警为 **0**，无需修改代码。
  - [x] `tauri-package-check` job（macos-latest）：`npm run tauri build` 后断言 `bundle/macos/Fox.app` 目录存在、可执行文件可执行、`bundle/dmg/*.dmg` 至少 1 个，并 `upload-artifact`（`if-no-files-found: error`）上传 `.app` 与 `.dmg`。顺带修复打包瑕疵：`src-tauri/tauri.conf.json` 新增 `"mainBinaryName": "Fox"`，`Fox.app/Contents/MacOS/Fox` 与 `CFBundleExecutable = Fox` 不再是 Cargo 默认的 `app`。
  - [x] 浏览器 E2E：新增 `scripts/e2e-browser.mjs`（devDependency `playwright@^1.66.0`，`npm run e2e`），程序化启动 Vite dev server（隔离 `cacheDir: node_modules/.vite-e2e` 避免与单测竞争）并对真实 Chromium 跑 5 个场景，每场景独立 BrowserContext：
    1. **Mermaid 安全**：含 `onerror` 图片标签与 `javascript:` click 链接的 diagram，断言渲染后 SVG 无 `script/foreignObject/iframe/object/embed/image`、无 `on*` 属性、无危险 URL、无 `tracker.example` 残留、`alert()` 未触发、无外部网络请求；
    2. **外链图片拦截**：默认显示「外链图片已拦截 / 防信标追踪」卡片，不挂载 `<img>` 且 `tracker.example` **零请求**；点击「加载此图」后网关解除并发出 1 次请求（被测试路由拦截，显示「外链图片加载失败」降级卡片）；
    3. **API Key 脱敏**：保存 `sk-e2e-secret-ABCD1234WXYZ` 后重新打开设置显示 `sk-••••••••WXYZ` + 「脱敏占位」，可见 DOM / input value / 页面重载后均不含明文，点「更换密钥」后输入框为空不预填；
    4. **工作区边界**：经 `webkitdirectory` 导入虚拟文件夹（`README.md`、`guide/intro.markdown`、`notes.txt`、`node_modules/.../README.md`、`.git/README.md`、`dist/README.md`、`logo.png`），断言侧边栏计数为 `2` 且被忽略目录内容不泄露；
    5. **编辑保存**：浏览器沙盒模式下进入编辑 → 修改草稿 → 「保存更改」→ 出现「已更新当前文档视图」提示 → 退出编辑后渲染新内容 → 再次进入编辑草稿为已保存内容，且全程未调用任何原生 `invoke`。
    - 失败即抛错并汇总所有 `pageerror` / 非预期 `console.error`；变异测试已验证：把 `MermaidBlock` 的 `sanitizeMermaidSvg(svg)` 去掉后 E2E 在第 1 场景即失败（`active/external-content element inside rendered SVG`），恢复后 5/5 通过。
  - [x] 单测新增 **Test 24**（`scripts/run-tests.mjs`）作为 CI 门禁契约：断言 `build.yml` 含 `npm audit --omit=dev --audit-level=high`、`npm test`、`npm run build`、`cargo fmt --check`、`cargo clippy ... --all-targets -- -D warnings`、`cargo test`、`npx playwright install`、`npm run e2e`、`npm run tauri build`、`.app`/`.dmg` 存在性断言与 artifact 上传，`rust-toolchain.toml` 固定 stable + rustfmt + clippy，且无 `continue-on-error` / `if: always()`。
- **验收结果**：本地 `npm test` **25/25**、`npm run e2e` **5/5**、`npm run lint:rust`（fmt + clippy）0 告警、`npm run test:rust` **6/6**、`npm audit --omit=dev` **0 漏洞**、`npm run build` 成功、`npm run tauri build` 产出 `Fox.app` 与 `Fox_*.dmg` 并通过产物存在性检查。推送到 `main` / 开 PR 后 4 个 job 在 GitHub Actions 并行运行，失败即阻断合并。
- **预估**：0.5–1 天　**依赖**：顺序 1–5
- **涉及文件**：`.github/workflows/build.yml` · `package.json` · `package-lock.json` · `scripts/e2e-browser.mjs`（新增）· `scripts/run-tests.mjs` · `src-tauri/rust-toolchain.toml`（新增）· `src-tauri/rustfmt.toml`（新增）· `src-tauri/src/lib.rs`（仅格式化）· `src-tauri/tauri.conf.json`（`mainBinaryName`）

### 7. 规划书 9.4 节「用户验证」实地访谈与反馈汇总（验收 · 原 Task 14）
- **目标**：邀请 5～10 名目标用户完成真实阅读任务，通过访谈与零遥测自愿问卷验证核心伴读价值与 Fox 动效接受度。
- **待办清单**：
  - [ ] 确认最新代码（含 P1 修复与安全整改）已部署至 `https://foxai.app.tc/`。
  - [ ] 按 [USER_VALIDATION_9.4.md](USER_VALIDATION_9.4.md) 招募 5～10 名覆盖开发者 / 学生 / 知识工作者的受测者，使用 [USER_VALIDATION_SAMPLE.md](USER_VALIDATION_SAMPLE.md) 完成任务卡。
  - [ ] 汇总 6 维评分与访谈记录，回填验收报告，形成至少 1 条可执行改进项。
- **验收标准**：完成全部访谈并产出汇总评分表；核心价值指标达到验收门槛。
- **预估**：3–5 天（含外部协调）　**依赖**：最新版本上线
- **涉及文件**：`docs/USER_VALIDATION_9.4.md` · `docs/USER_VALIDATION_SAMPLE.md` · `docs/REGRESSION_TEST_REPORT_v0.2.0.md`

### ✅ 8. P2 布局打磨与 v0.2.1 发布（原 Task 15 · 已完成 2026-12-18）
- **目标**：解决回归测试中发现的 3 项中低优先级窄屏布局问题，并补齐 macOS 正式公证凭据。
- **已完成清单**：
  - [x] `ChatPanel` 顶栏：mascot 槽位改为 `min-w-0 flex-1 overflow-hidden`；`fox-chat-header` 作为 inline-size 容器，窄分栏（≤460px）先折叠模型徽章、再折叠阅读进度与状态文字，彻底消除与「导出 / 清空 / 主题 / 设置」图标的重叠（`src/components/ChatPanel.tsx` · `FoxMascot.tsx` · `src/index.css`）。
  - [x] `MarkdownReader` 顶栏：标题行独立为 `min-w-0 overflow-hidden`（最近文档下拉菜单仍挂在外部 `relative` 容器，不被裁剪）；`fox-reader-header` 容器查询在窄阅读区隐藏已读徽章 / 文字标签 / 计数并将编辑开关收为图标，右侧操作组允许收缩（`src/components/MarkdownReader.tsx` · `src/index.css`）。
  - [x] `390×844` 移动端：`<768px` 改为「对话 / 阅读」底部标签单栏切换（默认阅读，工作区侧栏在移动端隐藏），桌面仍按 `splitRatio` 双栏；`RemoteImageGate` 操作按钮 `flex-wrap` + `whitespace-nowrap`，不再单字竖排（`src/App.tsx` · `src/components/RemoteImageGate.tsx`）。
  - [x] 发布 `v0.2.1`：版本号统一升级至 `0.2.1`（`package.json` / `package-lock.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json`，提交 `8a46115`），推送 `v0.2.1` tag 触发 Release 流水线并成功发布（run `50217450726`）：6 个产物均已上传（`Fox_0.2.1_aarch64.dmg` · `Fox_0.2.1_x64.dmg` · `Fox_0.2.1_x64-setup.exe` · `Fox_0.2.1_x64_en-US.msi` · `Fox_aarch64.app.tar.gz` · `Fox_x64.app.tar.gz`）；`main` 的 CI 四门禁同步全绿（run `50217447683`）。
  - [ ] （可选 / 外部依赖）按 [APPLE_NOTARIZATION.md](APPLE_NOTARIZATION.md) 在 GitHub Repository Secrets 配置 Apple Developer ID 证书与 App Store Connect API Key，发布正式公证版 macOS 安装包 — 2026-12-18 核对：仓库 Secrets 未配置 Apple 凭据、本机无 Developer ID 身份，`v0.2.1` 以未签名产物发布（与 `v0.2.0` 一致，附 `xattr` 提示）。
- **验收结果**：真实 Chromium 窄屏截图复核（1280×800 + 工作区/编辑/55% 分栏、1280×800 + 35% 聊天分栏、390×844）3 项均无重叠、无横向滚动、按钮单行；`npm test` **27/27**、新增 `npm run e2e` **8/8**（3 个布局场景）、`npm run build` 与 `npm run build:budget` 通过（入口 105.4 KB gz / 首屏 271.7 KB gz / 全部 1681.7 KB gz）。
- **预估**：1 天　**依赖**：顺序 7（仅正式公证部分）
- **涉及文件**：`src/App.tsx` · `src/components/ChatPanel.tsx` · `src/components/FoxMascot.tsx` · `src/components/MarkdownReader.tsx` · `src/components/RemoteImageGate.tsx` · `src/index.css` · `scripts/e2e-browser.mjs` · `scripts/run-tests.mjs` · `docs/BUNDLE_BUDGET.md` · `docs/APPLE_NOTARIZATION.md`

### ✅ 9. 控制生产包体积（P2 · 性能 · 原 Task 22 · 已完成 2026-12-17）
- **目标**：降低首屏加载和后续发布产物的体积增长（改前 `elk-*.js` 1.5 MB / gzip 464 KB，`index-*.js` 904 KB / gzip 272 KB）。
- **已完成清单**：
  - [x] `vite.config.ts` 新增 `build.rollupOptions.output.manualChunks`：把 `katex` → `vendor-katex`、Markdown 管线（`react-markdown` / `remark-*` / `rehype-*` / `micromark*` / `mdast-util-*` / `hast-util-*` / `unified` / `unist-util-*` / `vfile` 等）→ `vendor-markdown`、`prismjs` → `vendor-prism`、`dompurify` → `vendor-dompurify` 拆为独立 vendor chunk；Mermaid 系列（`mermaid.core-*` / `elk-*` / `cytoscape*` / `*Diagram-*`）保持库自身的动态 `import()` 按需加载，不参与分组。
  - [x] 结果：入口 `index-*.js` 从 **272 KB gz 降到 104.9 KB gz**（869 KB → 369 KB raw），达成「首屏 `index` gzip ~150 KB 内」目标；首屏仍为 5 个 chunk 合计 271.2 KB gz（与改前总量持平，但入口瘦身 + vendor 可跨版本缓存）；KaTeX CSS 独立为 `vendor-katex-*.css`。生产构建产物经真实 Chrome 冒烟验证：示例文档 KaTeX（4 个公式节点）与 Mermaid SVG 正常渲染，0 页面错误、0 外链请求。
  - [x] 新增 `scripts/check-bundle-budget.mjs`（`npm run build:budget`）：读取 `dist/index.html` 与 `dist/assets`，按 gzip(level 9) 校验 `BUNDLE_BUDGET` —— 入口 130 KB / 首屏 JS 320 KB / eager chunk 110 KB / lazy chunk 500 KB / 全部 JS 1800 KB；超预算退出码 1。CI `frontend` job 在 `Typecheck and Build` 后新增 `npm run build:budget` 阻断门禁。
  - [x] 新增 `docs/BUNDLE_BUDGET.md`：记录首屏 / KaTeX / Markdown 管线 / Prism / DOMPurify / Mermaid / ELK 的 gzip 基线、分块策略、预算字段与复现命令。
  - [x] 单测新增 **Test 25**（`scripts/run-tests.mjs`）：对 `evaluateBundleBudget` 做合规 dist 通过、超大入口 / 超大 lazy chunk / 收紧预算均被报告的断言；Test 24 追加 CI 必须执行 `npm run build:budget` 与预算脚本 / 文档存在的契约断言。`npm test` **26/26** 通过。
- **验收结果**：`npm run build` 成功、`npm run build:budget` 通过（Top-12 chunk 输出 + first-load 271.2 KB gz + total JS 1681.2 KB gz）、`npm test` 26/26、`npm run e2e` 5/5。剩余 >500 KB 告警仅来自 Mermaid 自身的懒加载 chunk（`elk` 451 KB gz / `mermaid.core` 151 KB gz / `cytoscape` 141 KB gz / `cynefin` 136 KB gz），属按需加载并在 `lazyPrefixes` 豁免清单内。
- **预估**：0.5–1 天
- **涉及文件**：`vite.config.ts` · `scripts/check-bundle-budget.mjs`（新增）· `docs/BUNDLE_BUDGET.md`（新增）· `package.json` · `scripts/run-tests.mjs` · `.github/workflows/build.yml`

### ✅ 10. 更新文档与验收状态（P2 · 文档 · 原 Task 23 · 已完成 2026-12-17）
- **目标**：让 README、回归报告和任务清单与当前实现保持一致。
- **已完成清单**：
  - [x] 将 README 中「17 项自动化用例」更新为实际数量：**27 项单元 / 契约用例（`npm test`）+ 8 个真实 Chromium 浏览器场景（`npm run e2e`）+ 6 项 Rust 后端测试（`npm run test:rust`）**（Task 23 完成时为 26 + 5 + 6，Task 15 布局回归后回填为当前数字），并补充 `build:budget` 体积预算校验说明与覆盖范围（IndexedDB 清理 / 外部编辑冲突 / Mermaid 安全 / 公证脱敏 / Bundle 预算 / CI 门禁契约 / 窄屏布局）。
  - [x] 修正「只读沙箱 — 不修改原文档」等已不适用于编辑模式的描述（中英文 README）：改为「**默认只读，慎写原文**」——默认只读沙箱不写源文件并禁用危险 HTML / 脚本；仅用户主动进入编辑模式并保存（或确认 Patch）才写回，写回前检测外部修改并提供覆盖 / 重新载入 / 合并，写入为同目录临时文件 + 原子替换。
  - [x] 同步英文 README（`README_EN.md`）：测试数量与命令、设计原则措辞、文档列表新增 `docs/BUNDLE_BUDGET.md`；中文 README 文档列表同样新增。
  - [x] 更新 `docs/REGRESSION_TEST_REPORT_v0.2.0.md`：顶部加注回填说明，保留 12-16 原始数字；新增第五节「Phase E 整改后实测基线（2026-12-17 回填）」——自动化基线表（当前 27/27 · 8/8 · 6/6 · 体积预算 · 0 漏洞 · 打包）、问题清单状态表（#1～#5 均已修复、待线上重新部署）、整改完成情况与仍待外部条件项。
  - [~] 完成顺序 7 的用户验证并把结果回填到验收报告 — **未完成（外部依赖）**：需先将含最新整改的代码部署至 `https://foxai.app.tc/` 后招募 5～10 名目标用户开展 9.4 节访谈，属外部协调事项，本地无法代办；已在回归报告 5.3 中明确标注为待外部条件。
  - [~] 在修复 P2 布局和正式签名后更新顺序 8 的状态 — **布局与 v0.2.1 发布已完成（2026-12-18）**：3 项 P2 布局已修复并回填顺序 8 章节，`v0.2.1` 已按未签名降级策略发布；正式公证仍待 GitHub Secrets 配置 Apple Developer 凭据，按 [APPLE_NOTARIZATION.md](APPLE_NOTARIZATION.md) 后续推进。
- **验收结果**：`README.md` / `README_EN.md` / `docs/REGRESSION_TEST_REPORT_v0.2.0.md` / `docs/TODO.md` 四份文档与当前实现一致；`npm test` **27/27**、`npm run e2e` 8/8、`cargo test` 6/6 复跑通过。
- **预估**：0.5 天　**依赖**：全部（顺序 7、8 属外部 / 后续依赖，Phase E 范围内可本地完成项全部收口）
- **涉及文件**：`README.md` · `README_EN.md` · `docs/REGRESSION_TEST_REPORT_v0.2.0.md` · `docs/TODO.md`

---

## 📊 当前已完成里程碑速查

- [x] **P0 缺陷根治**：选区 `[解释]` 流式直发、`react-markdown` v9 行内代码修复、模式 B 视口章节提取
- [x] **P1 性能加固**：rAF 滚动节流、250ms 防抖持久化、哈希文档唯一 ID、流式消息 docId 隔离
- [x] **V0.2 伴读功能**：TOC 抽屉大纲、`Cmd+F` 文档搜索、KaTeX 公式、Mermaid 架构图、深色模式
- [x] **交互与安全**：单条 `[换模型重答]`、首次外部域名确认弹窗、导出 Markdown 笔记
- [x] **Fox 矢量吉祥物**：原生 SVG 渲染、尾巴旋转映射阅读进度、耳朵状态映射、减弱动画模式
- [x] **桌面化底座**：Tauri 2 配置、CORS-free 原生网络、本地相对图片解析、文件关联与 Finder 参数
- [x] **发布与质量体系**：`v0.2.0` / `v0.2.1` 多平台正式发布与线上体验站（`foxai.app.tc`）、`npm test` 自动化测试网（27/27）、`npm run e2e` 浏览器 E2E（8/8）、`cargo test`（6/6）、CI 四门禁（frontend / rust / e2e / tauri-package-check，frontend 含 `npm run build:budget` 体积预算）、`docs/BUNDLE_BUDGET.md` 体积基线、线上回归报告与 9.4 节用户验证工具包
- [x] **P2 窄屏布局打磨**：ChatPanel / MarkdownReader 顶栏容器查询自适应、`390px` 单栏「对话 / 阅读」切换、远程图片闸门按钮单行，3 个新增浏览器 E2E 场景与 1 个源码契约用例全部通过
- [x] **Phase E 体检整改收官（2026-12-17）**：P0（工作区回退恢复、Mermaid 安全边界、公证凭据脱敏）→ P1（依赖审计清零、IndexedDB 完整清理、外部编辑冲突保护 + 原子写入、CI 四门禁与浏览器 E2E）→ P2（vendor 拆包与 gzip 体积预算、README / README_EN / 回归报告 / TODO 文档对齐）全部完成；剩余仅 9.4 用户验证与 v0.2.1 P2 布局/正式公证两项外部依赖
