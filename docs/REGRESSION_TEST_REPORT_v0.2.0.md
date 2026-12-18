# Fox v0.2.0 线上回归测试与验收报告

> **测试日期**：2026-12-16（v0.2.0 线上回归）· **整改回填**：2026-12-17（Phase E 体检整改后）  
> **测试目标**：[https://foxai.app.tc/](https://foxai.app.tc/)（线上 Web 部署）与 [GitHub Release v0.2.0](https://github.com/yourwayai/fox/releases/tag/v0.2.0)（提交 `b8d4d5e`）  
> **参照基准**：《[Fox_Markdown_AI_伴读工具项目规划书.md](Fox_Markdown_AI_伴读工具项目规划书.md)》第 9.1～9.3 节与 Phase C 交付特性

> 📌 **回填说明**：第一节表格保留 2026-12-16 线上回归当日的原始数字（`17 passed` / `2 passed`）。该日之后主干合入了 Phase E 体检整改（Mermaid 安全边界、公证凭据脱敏、依赖升级、IndexedDB 清理、外部编辑冲突保护、CI 门禁、包体积预算），当前本地最新实测基线见文末「**五、Phase E 整改后实测基线（2026-12-17）**」，自动化数量已增至 **`npm test` 27/27 · `npm run e2e` 8/8 · `cargo test` 6/6**。

---

## 一、测试执行摘要

| 检查维度 | 检查项 | 结果 | 详情 |
| :--- | :--- | :---: | :--- |
| **本地自动化测试** | `npm test` (`scripts/run-tests.mjs`) | ✅ 通过 | **17 passed, 0 failed** |
| **本地 TypeScript & 打包** | `npm run build` (`tsc -b && vite build`) | ✅ 通过 | 编译产物与线上 `index-BwPZLOuQ.js` / `index-DihHWd5I.css` 一致 |
| **Rust 后端单元测试** | `cd src-tauri && cargo test` | ✅ 通过 | **2 passed, 0 failed**（`test_scan_and_read_workspace_markdown`、`test_keychain_lifecycle`） |
| **线上站点可用性** | `https://foxai.app.tc/` HTTP/2 + CloudFront / Amplify | ✅ 通过 | 返回 HTTP 200，HSTS / `nosniff` 响应头完备，浏览器控制台 **0 console errors** |
| **Release v0.2.0 产物** | GitHub Release 6 个跨平台安装包 | ✅ 通过 | 全部 6 个资产文件 URL 均返回 **HTTP 200**（非 Draft 状态） |
| **核心功能与安全回归** | 阅读、渲染、选区、预览、配置、密钥脱敏、拦截闸门 | ✅ 通过 | 主流程与安全红线均符合预期 |
| **视觉与响应式回归** | 浅色/深色代码高亮、浮动工具栏、三栏头栏、390px 移动端 | ⚠️ 发现 5 项 UI 问题 | 见第四节「回归发现的问题清单」，建议在外部用户验证前优先修复 P1 项 |

---

## 二、线上功能与安全回归矩阵（基于实测记录）

### 2.1 规划书 9.1 功能验收回归

| 编号 | 验收项 | 测试操作 | 实测结果 |
| :---: | :--- | :--- | :---: |
| F1 | 常见 Markdown 渲染 | 线上默认示例文档加载：标题、列表、引用、行内代码、表格、KaTeX（4 处数学公式）、Mermaid 流程图、TypeScript 代码块 | ✅ 正常渲染（⚠️ 浅色模式下代码块未高亮 token 对比度不足，见问题 #1） |
| F2 | 浮动大纲与正文搜索 | 点击“大纲 5”展开抽屉并点击章节跳转；点击“查找”搜索 `"Fox"` | ✅ 大纲 5 个标题准确跳转（进度 `44% -> 87% -> 96%`）；搜索高亮 `<mark>Fox</mark>` 并显示 `1/5` |
| F3 | Mermaid 源码/图表切换 | 点击 Mermaid 块右上角 `源码` 按钮 | ✅ 切换展示 `flowchart LR` 源码与 `图表` 切换按钮 |
| F4 | 划选文字与浮动工具条 | 选中正文引用段落触发 `mouseup` | ✅ 弹出 `解释` / `类比` / `推导` / `审查` / `加入提问` / `修改建议`（⚠️ 靠近右边缘时文字竖向折行，见问题 #2） |
| F5 | 引用添加与发送预览 | 点击 `加入提问` → 点击 `发送预览` | ✅ 左栏生成引用卡片且右侧阅读位置不跳动；预览弹窗准确展示 `269 / 4096 Tokens`、分段估算与系统指令 |
| F6 | Esc 层级防抖后退 | 打开 `发送预览` 后连续按 `Escape` | ✅ 第一次关闭 `发送预览`，第二次移除活跃引用卡片 |
| F7 | 服务配置保存与多标签设置 | 配置 DeepSeek 预设并保存；检查「AI 模型与服务」「划选指令预设 (4)」「外观与隐私」三标签页 | ✅ Fox 状态从 `需配置 AI 服务` 切换为 `准备就绪`，顶部显示 `deepseek-chat` |
| F8 | 刷新/重开持久化恢复 | 关闭标签页后重新打开 `https://foxai.app.tc/` | ✅ 自动恢复 `deepseek-chat` 配置、深色模式及 `58%` 阅读滚动位置 |
| F9 | Phase C 工作区侧边栏（Web） | 点击 `工作区` 按钮展开并收起侧边栏 | ✅ 正常展开本地知识库提示与 `选择文件夹` 入口 |
| F10 | Phase C 轻量编辑（Web） | 点击 `只读` 切换至 `编辑中`、进入双栏预览并修改保存 | ✅ 正常统计行数/字符数、切换双栏预览、保存变更并切回 `只读` |

> **注**：本次线上回归使用测试用占位密钥触发真实网络校验，未调用收费云端真实模型流式输出（`api.deepseek.com` 返回 401 鉴权失败）；真实 AI 流式回答与“换模型重答”及 Diff Patch 采纳建议在 9.4 真实用户环境中使用自有有效密钥完成端到端实测。  
> **回填（2026-12-18）**：已使用真实 OpenAI 兼容端点（OpenRouter 免费路由）完成上述真实流式输出、换模型重答、Diff/Patch 采纳与错误分类的端到端验收，11/11 通过，详见第七节。

### 2.2 规划书 9.2 稳定性与安全验收回归

| 编号 | 验收项 | 测试操作 | 实测结果 |
| :---: | :--- | :--- | :---: |
| S1 | API Key 掩码与脱敏 | 保存 `sk-test-regression-99887766` 后重开设置弹窗 | ✅ 展示 `sk-••••••••7766`、`脱敏占位`、`已安全就绪` 与 `更换密钥` 按钮，未回显明文 |
| S2 | 首次外发域名安全提示 | 向 `api.deepseek.com` 发起首次提问 | ✅ 弹出 `首次外发服务安全提示`，明确展示目标域名、直连说明与“记住此域名”勾选项 |
| S3 | 无效密钥错误反馈 | 使用测试密钥确认外发请求 | ✅ Fox 状态切换为 `请求异常`，显示明确提示 `鉴权失败：API Key 无效或未授权。` 与 `重试（保留原上下文）` |
| S4 | 外链图片防信标闸门 | 通过编辑模式插入 `![Beacon Test](https://tracker.example.com/pixel.png?id=1)` 并切回只读 | ✅ 显示 `外链图片已拦截 · 防信标追踪 · tracker.example.com` 占位卡片，DOM 中无对应 `<img>` 节点，未产生外发请求 |
| S5 | 危险链接与脚本注入防护 | 插入 `[Dangerous Link](javascript:alert(1))` 与 `<script>window.__xssTriggered = true;</script>` | ✅ `javascript:` 链接降级为纯文本，`a[href*="javascript"]` 不存在；`<script>` 原样转义文本输出，`window.__xssTriggered === false` |
| S6 | 零控制台报错 | 全程监控浏览器 `console` | ✅ `entries: []`（0 error / 0 warning） |

### 2.3 GitHub Release v0.2.0 产物可达性检查

| 产物文件名 | 大小 | HTTP 状态 |
| :--- | :---: | :---: |
| `Fox_0.2.0_aarch64.dmg` | 11,531,564 B | ✅ HTTP 200 |
| `Fox_0.2.0_x64.dmg` | 11,692,690 B | ✅ HTTP 200 |
| `Fox_0.2.0_x64-setup.exe` | 8,342,711 B | ✅ HTTP 200 |
| `Fox_0.2.0_x64_en-US.msi` | 10,153,984 B | ✅ HTTP 200 |
| `Fox_aarch64.app.tar.gz` | 10,754,703 B | ✅ HTTP 200 |
| `Fox_x64.app.tar.gz` | 10,934,036 B | ✅ HTTP 200 |

---

## 三、发现的线上视觉与布局回归问题清单

以下 5 个问题均由本次线上真实浏览器（`1280×800` 与 `390×844`）交互与截图实测发现：

### 1. [P1 · 视觉可读性] 浅色模式下代码块未高亮 Token 文字极暗（暗底黑字）— ✅ 已修复并上线（2026-12-18 复核）
- **现象**：在浅色模式（Light Mode）下，TypeScript 代码块背景为深色 `#1A1D24`，但未被 Prism 标记 `token` 类的标识符/类型名（如 `id`、`choices`、`delta`、`content`、`stream`、`Uint8Array`）继承了 `.markdown-body` 的深灰文字颜色 `#2D3139`，导致几乎无法辨认（深色模式下正常）。
- **根因定位**：[CodeBlock.tsx](file:///Users/milong/Google%20Drive/My%20Macbook%20Air/Fox/src/components/CodeBlock.tsx#L87-L94) 中降级分支（第 94 行）带有 `text-neutral-200`，但高亮分支（第 87 行 `<pre className="!bg-transparent !p-0 !m-0">`）缺少 `text-neutral-200`。
- **修复与验证**：已补充 `text-neutral-200` 并新增自动化断言（Test 18），本地生产预览浅色模式实测可读性恢复正常。

### 2. [P1 · 交互视觉] 划选浮动工具条靠近右边界时按钮文字竖向折行 — ✅ 已修复并上线（2026-12-18 复核）
- **现象**：选中靠近页面右侧或较宽段落时，浮动工具条中的 `解释`、`类比`、`推导`、`审查`、`加入提问`、`修改建议` 折行成两行（如 `解\n释`、`加入提\n问`）。
- **根因定位**：[MarkdownReader.tsx](file:///Users/milong/Google%20Drive/My%20Macbook%20Air/Fox/src/components/MarkdownReader.tsx#L1173-L1211)（以及 [ChatPanel.tsx](file:///Users/milong/Google%20Drive/My%20Macbook%20Air/Fox/src/components/ChatPanel.tsx) 二次追问工具条）存在两重原因：按钮缺少 `whitespace-nowrap` 与 `w-max`；且 `.fox-pop-in` 动画覆写了外层 `-translate-x-1/2` 的 `transform`，导致工具条左边缘落于居中位置并在右侧触发 shrink-to-fit 挤压。
- **修复与验证**：已拆分外层定位容器（`-translate-x-1/2`）与内层 `.fox-pop-in` 动画容器，统一增加 `w-max max-w-[calc(100vw-24px)] overflow-x-auto whitespace-nowrap` 与 `clampFloatingToolbarX` 视口边界钳制；本地预览实测 6 项按钮均保持单行（`24px` 高）且居中无裁切。

### 3. [P2 · 中等宽度布局] 对话生成记录后 ChatPanel 顶栏发生重叠
- **现象**：产生对话消息后，顶栏新增「导出笔记」「清空会话」按钮，在约 35% 分栏宽度下右侧按钮组与 `deepseek-chat` 模型徽章向左挤压并覆盖 `Fox 状态 / 阅读进度` 文字区域。
- **根因定位**：[ChatPanel.tsx](file:///Users/milong/Google%20Drive/My%20Macbook%20Air/Fox/src/components/ChatPanel.tsx#L546-L609) 中 `FoxMascot` 缺少 `min-w-0 flex-1 overflow-hidden`，右侧操作容器使用 `flex-shrink-0` 导致整体超出父容器宽度时向左重叠。
- **修复建议**：为 `FoxMascot` 外层或根容器补充 `min-w-0 flex-1`，并在窄栏宽度下对模型名徽章适当缩短 `max-w` 或设置优先级折叠。

### 4. [P2 · 三栏宽度布局] 工作区侧边栏 + 双栏同时展开时阅读器顶栏徽章重叠
- **现象**：在 `1280×800` 下同时打开左侧「工作区侧边栏」与「双栏编辑预览」时，阅读器顶栏左侧的 `编辑中` 按钮与右侧 `工作区` 按钮图标发生轻微重叠，且文档标题被完全挤没。
- **根因定位**：[MarkdownReader.tsx](file:///Users/milong/Google%20Drive/My%20Macbook%20Air/Fox/src/components/MarkdownReader.tsx#L741-L790) 左侧容器（`dropdownRef`）虽有 `min-w-0 flex-1`，但因未设置内层裁剪且 `已读 %` + `编辑中` 均为 `flex-shrink-0`，在窄宽度下溢出覆盖右侧按钮栏。
- **修复建议**：将文档标题与状态徽章放入独立 `min-w-0 overflow-hidden` 容器（保留 `dropdownRef` 定位下拉菜单不被裁剪），并在窄阅读区下隐藏 `已读 %` 徽章或使用图标紧凑模式。

### 5. [P2 · 移动端窄屏适配] `390×844` 手机视口下左右强制分栏导致严重拥挤
- **现象**：在 `390×844` 移动端浏览器中打开 `https://foxai.app.tc/`，虽然页面无横向溢出（`scrollWidth === innerWidth === 390`），但因 [App.tsx](file:///Users/milong/Google%20Drive/My%20Macbook%20Air/Fox/src/App.tsx#L201-L219) 固定横向左右分栏，左栏（~140px）与右栏（~245px）顶/底栏均出现文字重叠或裁切，且 `RemoteImageGate` 内按钮竖排单字折行。
- **修复建议**：若面向移动端在线体验用户开放，建议在 `< 768px` 下增加「阅读 / 对话」底部或顶部标签页切换模式；若定位为桌面宽屏工具，建议在移动端首屏补充宽屏/桌面端使用提示横幅，并给 `RemoteImageGate` 按钮容器增加 `flex-wrap` 与 `whitespace-nowrap`。

---

## 四、回归结论与下一步建议

- **核心链路与安全红线**：v0.2.0 在核心伴读交互、持久化恢复、外发域名确认、API Key 脱敏、外链图片防信标、脚本/危险协议过滤以及 Release 跨平台构建交付方面 **全部通过验收**。
- **上线与用户验证建议**：建议先修复上述 **#1（浅色代码块文字对比度）** 与 **#2（划选工具条折行）** 两项直接影响首次阅读观感的 P1 问题并重新部署至 `https://foxai.app.tc/`，再依照《[USER_VALIDATION_9.4.md](USER_VALIDATION_9.4.md)》邀请 5～10 名目标用户开展真实阅读验证。  
  > 回填（2026-12-18）：#1～#5 已全部修复，最新构建已部署至 `https://foxai.app.tc/` 并复核通过（见 6.2）；9.4 用户验证暂缓（见 6.4）。

---

## 五、Phase E 整改后实测基线（2026-12-17 回填）

> 本节记录体检整改（`docs/TODO.md` 阶段五，Item 0 与 Task 16～23）完成后的本地实测状态，用于替代第一节表格中已过时的「17 passed / 2 passed」作为当前基线。

### 5.1 自动化基线

| 检查维度 | 命令 | 结果 | 详情 |
| :--- | :--- | :---: | :--- |
| 单元 / 契约测试 | `npm test` | ✅ 通过 | **27 passed, 0 failed**（原 17 项 + Test 19~25：Mermaid 安全、公证脱敏、IndexedDB 清理、外部编辑冲突、CI 门禁、Bundle 预算 + Test 26：P2 布局契约） |
| 浏览器 E2E | `npm run e2e`（Playwright + 真实 Chromium） | ✅ 通过 | **8 passed, 0 failed**：Mermaid 安全、外链图片拦截、API Key 脱敏、工作区边界、编辑保存、窄分栏 Chat 顶栏、窄阅读区 Reader 顶栏、移动端单栏切换与图片闸门按钮 |
| Rust 后端测试 | `cargo test` | ✅ 通过 | **6 passed, 0 failed**（原 2 项 + 外部编辑冲突检测、原子写入、失败不留临时文件、中断写入四项；`test_keychain_lifecycle` 在无可用系统凭据库的环境自动跳过，如 Ubuntu CI 的 mock 后端，设置 `FOX_REQUIRE_KEYCHAIN_TEST=1` 可强制严格校验） |
| Rust 静态检查 | `cargo fmt --check` · `cargo clippy --all-targets -- -D warnings` | ✅ 通过 | 0 差异 / 0 告警 |
| 前端构建与体积预算 | `npm run build` · `npm run build:budget` | ✅ 通过 | 入口 `index` 105.4 KB gz（原 272 KB gz）· 首屏 JS 271.7 KB gz · 全部 JS 1681.7 KB gz，全部在 `docs/BUNDLE_BUDGET.md` 预算内 |
| 依赖审计 | `npm audit --omit=dev --audit-level=high` | ✅ 通过 | **0 漏洞**（原 1 high DOMPurify + 4 low KaTeX 全部清零） |
| macOS 桌面打包 | `npm run tauri build` | ✅ 通过 | 产出 `Fox.app`（`mainBinaryName: Fox`）与 `Fox_*.dmg` |

### 5.2 回归问题清单状态

| 编号 | 问题 | 状态 |
| :---: | :--- | :--- |
| #1 | 浅色模式代码块未高亮 Token 极暗 | ✅ 已修复（`CodeBlock.tsx` 补 `text-neutral-200`，Test 18 断言），**已随最新构建上线（2026-12-18 复核）** |
| #2 | 划选浮动工具条靠近右边界竖向折行 | ✅ 已修复（拆分定位/动画层 + `clampFloatingToolbarX` 钳制，Test 18 断言），**已随最新构建上线（2026-12-18 复核）** |
| #3 | 对话生成记录后 `ChatPanel` 顶栏重叠 | ✅ 已修复（容器查询：窄分栏先折叠模型徽章 / 阅读进度；mascot 槽位 `min-w-0 flex-1 overflow-hidden`，状态文字不再被操作图标覆盖，E2E 断言零重叠） |
| #4 | 工作区侧边栏 + 双栏编辑同时展开时 `MarkdownReader` 顶栏徽章重叠 | ✅ 已修复（标题行独立 `min-w-0 overflow-hidden`、下拉菜单仍可逸出；窄阅读区隐藏已读徽章 / 文字标签 / 计数，编辑开关收成图标，E2E 断言标题可见且操作组不越界） |
| #5 | `390×844` 移动端左右强制分栏拥挤 | ✅ 已修复（`<768px` 改为「对话 / 阅读」底部标签单栏切换；`RemoteImageGate` 按钮 `flex-wrap` + `whitespace-nowrap`，E2E 断言 390px 无横向滚动、按钮单行且切换正常） |

### 5.3 体检整改完成情况

- ✅ Mermaid 渲染安全边界收紧（`securityLevel: 'strict'` + DOMPurify SVG 清洗 + CSP 最小策略 + `assetProtocol.scope` 收窄）
- ✅ macOS 公证凭据日志脱敏（敏感参数渲染为 `[REDACTED]`、子进程输出脱敏）
- ✅ 生产依赖审计清零（`dompurify@3.5.1`、`katex@0.19.1` overrides）
- ✅ IndexedDB 文档数据完整清理（修复 `keyPath` 写错导致数据从未写入的隐藏缺陷）
- ✅ 外部编辑冲突保护（哈希 + mtime 检测、覆盖 / 重新载入 / 合并三选一、原子写入）
- ✅ CI 四门禁（`frontend` / `rust` / `e2e` / `tauri-package-check`）+ 包体积 gzip 预算门禁
- ✅ README / README_EN / 本报告 / `docs/TODO.md` 与当前实现对齐（Task 23）
- ✅ P2 三项窄屏布局问题已修复并通过真实 Chromium 回归（Task 15 的布局部分，2026-12-17）
- ✅ `v0.2.1` 已发布（2026-12-18，tag `v0.2.1` → 提交 `8a46115`）：Release 流水线三平台构建成功并发布 6 个安装产物；因仓库未配置 Apple Secrets，按降级策略输出未签名产物并附 `xattr` 提示
- ⏳ **仍待外部条件**：`docs/TODO.md` 顺序 7（Task 14 · 9.4 用户验证访谈）**已决定暂缓**（2026-12-18，现阶段优先打磨工具），待后续启动时再按 [USER_VALIDATION_9.4.md](USER_VALIDATION_9.4.md) 招募 5～10 名真实用户（`https://foxai.app.tc/` 与 `https://demo.fox-app.loc.cc/` 均已运行最新构建，见 6.2）；`v0.2.1` 的 macOS 正式公证版需在 GitHub Secrets 配置 Apple Developer 凭据（见第六节）。

---

## 六、v0.2.1 发布、线上部署核对与验证材料预演（2026-12-18）

### 6.1 v0.2.1 发布结果

- **版本与提交**：`package.json` / `package-lock.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json` 统一升级至 `0.2.1`（提交 `8a46115`），推送 tag `v0.2.1` 触发 `Release - Cross-Platform Build & Publish`。
- **流水线结果**：`Test & Typecheck` → `Create Draft Release` → 三平台构建（macOS Apple Silicon aarch64、macOS Intel x64、Windows x64）→ `Publish GitHub Release` 全部成功（run `50217450726`）；`main` 上的 `CI - Quality & Build Verification` 四个 job（frontend / rust / e2e / tauri-package-check）同样全部通过（run `50217447683`）。
- **Release 产物**（[v0.2.1](https://github.com/yourwayai/fox/releases/tag/v0.2.1)，6 个均已上传）：
  - `Fox_0.2.1_aarch64.dmg`（11.45 MB）· `Fox_0.2.1_x64.dmg`（11.60 MB）
  - `Fox_0.2.1_x64-setup.exe`（8.29 MB）· `Fox_0.2.1_x64_en-US.msi`（10.11 MB）
  - `Fox_aarch64.app.tar.gz`（10.70 MB）· `Fox_x64.app.tar.gz`（10.87 MB）
- **签名状态**：仓库 Actions Secrets 为空、本机亦无 Developer ID 身份，按流水线降级策略发布未签名产物并在 Release 说明中附 `xattr -cr /Applications/Fox.app` 提示（与 `v0.2.0` 一致）。正式公证版仍需按 [APPLE_NOTARIZATION.md](APPLE_NOTARIZATION.md) 配置 Apple 凭据后重新发版。

### 6.2 线上站点 `https://foxai.app.tc/` 部署核对（2026-12-18 重新部署后复核）

| 检查项 | 结果 |
| :--- | :--- |
| 可用性 | HTTP 200（CloudFront + AWS Amplify：`x-amplify-cache: Miss`、HSTS / `nosniff` 头正常） |
| 当前线上入口构建 | `assets/index-CBiCZSz2.js`（380,321 bytes，**与本地 `dist/` 字节一致**）；CSS `assets/index-BNJfyPq0.css`；vendor 拆包 `vendor-katex-C4rb78br.js` / `vendor-markdown-DbkTYI8m.js` / `vendor-prism-C259BPV0.js` / `vendor-dompurify-OCMfzXPk.js` |
| 是否包含 Task 15 布局修复 | ✅ 是 — 线上入口含 `data-fox-mobile-pane` / `fox-chat-header` / `fox-reader-header` 标记及 `0.2.1` 版本号 |
| 真实浏览器复核 | 1280×800 与 390×844 加载 `https://foxai.app.tc/`：标题正常、`fox-chat-header` / `fox-reader-header` / `data-fox-mobile-pane` 均存在、`scrollWidth === innerWidth`（无横向滚动）、0 `pageerror` / 0 `console.error` |
| 部署历史 | 2026-12-18 重新部署前为旧构建 `index-Weh8C1lO.js`（缺 Task 15 标记）；重新部署后已与本地 `main` 构建对齐 |

> **结论**：`https://foxai.app.tc/` 已部署最新 `dist/`，包含 #1～#5 全部修复，可作为在线体验入口；在线演示站 `https://demo.fox-app.loc.cc/`（nginx，入口 `assets/index-Bvx9Yr-W.js`）同样已含 Task 15 标记与 `0.2.1` 版本号，两个入口均可用于后续 9.4 验证。

### 6.3 验证材料内部预演（非外部用户数据）

为确认 9.4 节验证样本 [USER_VALIDATION_SAMPLE.md](USER_VALIDATION_SAMPLE.md) 在最新生产构建上可正常使用，使用 `dist/` 静态服务 + 真实 Chromium 在 `1440×900` 与 `390×844` 两个视口完成一次内部走查（**不等同于 Task 14 的外部用户访谈**）：

| 检查项 | 实测结果 |
| :--- | :--- |
| 渲染完整性 | KaTeX 公式节点 **8** 个 · Mermaid 架构图 SVG **1** 个 · 代码块 1 个（73 个高亮 token）· 标题 6 个 ✅ |
| 代码块对比度（#1 修复验证） | 普通文字 13.39:1；高亮 token 最低 **6.37:1**（阈值 ≥ 4.5:1）✅ |
| 外链图片防信标 | `example.com` 示例图 **0 个 `<img>` 挂载、0 次外部请求**，占位卡片正常显示 ✅ |
| 划选工具条（#2 修复验证） | 6 个按钮（解释 / 类比 / 推导 / 审查 / 加入提问 / 修改建议）同一行（top=522），整体 467×38，完全在视口内 ✅ |
| 移动端 `390×844`（#5 修复验证） | 阅读单栏显示、对话隐藏；`scrollWidth = 390` 无横向滚动；底部「对话 / 阅读」Tab 可切换；「加载此图」按钮高 26px、`white-space: nowrap` ✅ |
| 稳定性 | 0 `pageerror` · 0 `console.error` · 0 外部网络请求 · 0 `alert` 弹窗 ✅ |

### 6.4 仍待外部条件

- **Task 14（9.4 用户验证访谈）— 暂缓（2026-12-18 决定）**：现阶段优先打磨工具，暂不开展外部招募与访谈；后续启动时使用已运行最新构建的 `https://foxai.app.tc/` 或 `https://demo.fox-app.loc.cc/`，按 [USER_VALIDATION_9.4.md](USER_VALIDATION_9.4.md) 完成 5 项任务卡与 6 维问卷并回填汇总评分表（本报告未代填任何虚构用户数据）。
- **macOS 正式公证发布**：在 GitHub Repository Secrets 配置 `APPLE_CERTIFICATE` / `APPLE_API_KEY` 等凭据后重新发版。

---

## 七、真实模型端到端验收（2026-12-18）

为补齐 2.1 节「注」中未用有效密钥实测的空白，新增可选的 `npm run e2e:live`（`scripts/e2e-live-model.mjs`），使用真实 Chromium 驱动本地应用连接真实 OpenAI 兼容端点，不经过任何 mock。

### 7.1 验收环境

| 项目 | 说明 |
| :--- | :--- |
| 端点 | `https://openrouter.ai/api/v1`（OpenAI 兼容，真实公网请求） |
| 主模型 | `openrouter/free`（OpenRouter 免费自动路由，本次实际路由至 `nvidia/nemotron-3.5-ultra-550b-a55b:free` 等免费模型） |
| 第二模型（换模型重答） | `nvidia/nemotron-3.5-super-vl:free` |
| 样本 | `docs/USER_VALIDATION_SAMPLE.md`（1898 字符） |
| 凭据安全 | API Key 通过本机 `~/.fox-e2e.env`（chmod 600）读取，未写入仓库、未出现在日志或报告中；测试结束后已删除该文件 |
| 结果文件 | `/tmp/fox-live-model-report.json` 与 9 张截图 `/tmp/fox-live-*.png` |

### 7.2 验收结果（11 / 11 通过）

| # | 验收项 | 结果 | 实测记录 |
| :---: | :--- | :---: | :--- |
| 1 | 配置 AI 服务：填写 Base URL / 模型 / Key → 测试连接 → 保存 | ✅ | 测试连接成功；保存配置 `openrouter/free` 并设为活跃 |
| 2 | API Key 脱敏 | ✅ | 重开设置显示 `sk-••••••••` 占位；DOM 与输入框均无明文 |
| 3 | 加载验证样本 | ✅ | `USER_VALIDATION_SAMPLE.md`（1898 字符）正常渲染 |
| 4 | 全文提问 + 首次外发域名确认 + 真实流式 | ✅ | 弹出域名确认（`openrouter.ai`）→ 确认后流式返回 399 字符（4 次增量）；请求体 `stream: true` 且含【文档正文】 |
| 5 | 选区提问「解释」 | ✅ | 划选第 1 节 129 字符段落 → 回答 210 字符；用户消息带选区引用；请求体仅含【选区原文】、不含【文档正文】；已记住域名不再弹窗 |
| 6 | 发送预览（所见即所发） | ✅ | 预览面板展示选区范围与选区原文，与发送内容一致 |
| 7 | 停止生成 | ✅ | 流式输出 57 字符时点击「停止回答」→ 状态转为 done、保留部分内容，等待 1.2s 无继续增长 |
| 8 | 换模型重答 | ✅ | 配置第二个模型后点击「换模型重答」→ 菜单选择 `nvidia/nemotron-3.5-super-vl:free` → 生成 648 字符新回答，`modelName` 切换正确 |
| 9 | Diff / Patch 采纳与撤销 | ✅ | 选区「修改建议」返回 ```markdown 块 → 差异弹窗（匹配原文行、+ 新增 / - 删除计数）→ 应用到文档（1898 → 1962 字符）→ 横幅「已更新当前文档视图」+「撤销上次 Patch」→ 撤销后恢复原文 |
| 10 | 错误处理 401 | ✅ | 无效 Key 返回中文提示「鉴权失败：API Key 无效或未授权。」 |
| 11 | 错误处理 400 | ✅ | 无效模型名返回「服务返回错误 (400): … is not a valid model ID」，界面不崩溃 |

- 本轮共捕获 **8 次** `/chat/completions` 请求，**0 `pageerror`**、**0 未处理 `console.error`**（无任何告警白名单）。
- 说明：`openrouter/free` 为免费共享路由，个别请求耗时波动较大（本次选区提问 60.2s，其余 1～26s）；`e2e:live` 脚本已对超时与换模型重答增加重试，但不纳入 CI，避免外部免费配额导致流水线不稳定。

### 7.3 结论

真实模型链路（配置 → 安全确认 → 流式输出 → 选区上下文 → 停止 → 换模型 → Diff/Patch 采纳与撤销 → 错误提示）全部通过，无需代码修复。验收中发现的既有 React `validateDOMNesting` 告警（`RemoteImageGate` 在段落内渲染块级节点）已于同日修复：占位卡片改为纯 `<span>` 行内结构并移除了 E2E 白名单（详见第八节）。


---

## 八、清理 RemoteImageGate 嵌套告警（2026-12-18）

真实模型验收中暴露的既有 React 告警 `validateDOMNesting(...): <div> cannot appear as a descendant of <p>` 已修复：

- **根因**：`react-markdown` 会把独立图片包裹在 `<p>` 中，而 `src/components/RemoteImageGate.tsx` 的拦截卡片 / 已放行包装 / 加载失败提示均使用块级 `<div>` / `<p>`，形成非法的 `<p>` 内嵌块级元素。
- **修复**：三处返回结构全部改为 `<span>`（配 `block` / `flex` / `inline-block` 等显示类），仅保留 `img`、`button` 等行内短语内容；视觉与交互保持不变。
- **回归保护**：
  - 从 `scripts/e2e-browser.mjs` 的 `Remote image gate` 与 `Mobile tab layout` 两个场景中**移除 `validateDOMNesting` 白名单**，若告警再次出现 E2E 将直接失败。
  - `scripts/run-tests.mjs` Test 26 新增契约断言：`RemoteImageGate.tsx` 不得再出现 `<div` / `<p` 标签，且 E2E 脚本不得再包含 `/validateDOMNesting/` 白名单。
  - `scripts/e2e-live-model.mjs` 同步移除该白名单。
- **验证**：`npm test` 27/27 通过；`npm run e2e` 8/8 通过（无任何 `validateDOMNesting` 告警，白名单已移除）；`npx tsc -b` 0 错误。

---

## 九、对齐规划书的小改（2026-12-18）

对照规划书 §4.3 / §4.4 / §4.5 / §7.2.7 / §9.2 完成 5 项增量改进，不改变既有配置格式与交互路径：

| # | 规划书条目 | 实现 | 涉及文件 |
| :---: | :--- | :--- | :--- |
| 1 | §4.5 按预算裁剪历史对话并标记范围变化 | `assemblePromptPreview` 先计算当前轮（系统指令 + 本次提问/文档）占用，再把剩余预算分配给历史；从最新消息向前保留连续历史，超预算时丢弃最早消息并清理孤立的助手回答（不单独发送没有对应提问的旧回答）。新增 `historyTotalCount` / `historyTrimmedCount` / `historyTrimmed`，`historyCount` 改为实际发送条数。预览面板显示“已省略最早的 N 条历史对话…”，用户消息气泡下方标注“历史已按预算裁剪…”。 | `src/services/aiService.ts`、`src/components/PromptPreviewModal.tsx`、`src/components/ChatPanel.tsx`、`src/store/useAppStore.ts`、`src/types/index.ts` |
| 2 | §4.3 流式响应、请求取消、超时与异常提示 | `streamChat` 增加连接超时（`REQUEST_TIMEOUT_MS` 30s）与流式空闲超时（`STREAM_IDLE_TIMEOUT_MS` 60s，每收到数据重置）；超时触发 `AbortController` 并给出“请求超时 / 响应超时”提示，空闲超时保留已生成内容。手动停止与超时区分：停止走 `onFinish('stopped')`。`testConnection` 增加 15s 超时。 | `src/services/aiService.ts`、`src/store/useAppStore.ts` |
| 3 | §4.4 区分鉴权错误、模型不存在、限流、接口不兼容、网络异常 | 新增 `classifyHttpError` 与 OpenAI 错误对象分类：401/403 鉴权失败、404 与 400/422 的模型不存在、429 限流、HTML 错误页 / 缺少 `choices` / 非 OpenAI SSE（如 Anthropic 原生协议）/ 非流式 JSON 缺少 `choices` 统一归为“接口不兼容”，网络失败归为“网络异常”。对忽略 `stream: true` 而返回完整 JSON 的代理做兼容展示。SSE 解析兼容 `data:` 后无空格写法，并处理流内 `error` 事件。 | `src/services/aiService.ts` |
| 4 | §4.3 远程服务要求 HTTPS；测试连接费用提示 | 新增 `AIService.validateBaseUrl`（仅 `localhost` / `127.0.0.1` / `::1` 允许 `http://`，其余必须 `https://`），设置面板保存与测试连接均内联报错（不再使用阻塞式 `alert`）；`streamChat` / `testConnection` 在发起请求前再次校验。测试连接按钮下方显示“测试连接会发送一条短消息，可能产生少量费用”。域名确认复用 `isLocalHostname`（修正 `[::1]` 判断）。 | `src/services/aiService.ts`、`src/components/SettingsModal.tsx`、`src/store/useAppStore.ts` |
| 5 | §9.2 流式中断后保留已有内容并标记未完成；§7.2.7 停止后服务端可能仍计费 | 停止生成时保留已生成内容并写入 `incomplete: true`；回答气泡显示“回答未完成（已手动停止）”、提示“模型服务端可能仍在继续生成并计费”并提供“重新生成回答”。`onFinish` 区分 `stopped` 与正常完成，空内容回退文案分别为“（已手动停止回答）”与“（未返回内容）”。 | `src/types/index.ts`、`src/store/useAppStore.ts`、`src/components/ChatPanel.tsx` |

### 9.1 验证结果

- `npm test`：**28 / 28 通过**（新增 Test 27，覆盖 HTTPS 校验、历史裁剪与孤立回答清理、错误分类、连接/空闲超时、手动停止、`testConnection` 超时与 HTML 识别、store `stopGeneration` 标记未完成，以及 UI/脚本契约）。
- `npm run e2e`：**9 / 9 通过**（新增第 9 个场景 `Spec alignment`：验证设置面板费用提示、远程 `http://` 内联拒绝且不弹 `alert`、本机 `http://localhost` 可保存、历史裁剪提示与预览面板提示、停止回答未完成标记与计费提示）。
- `npx tsc -b`：0 错误；`npm run build` + `npm run build:budget`：通过（首屏 274.6 KB gz / 总计 1684.6 KB gz）。
- `scripts/e2e-live-model.mjs`：停止生成步骤新增 `incomplete` 标记与界面提示断言，配置步骤新增费用提示断言，测试连接结果匹配补充超时 / 接口不兼容文案（该脚本需真实密钥，本次未运行）。

---

## 十、1 MB 文档可读性性能基准（2026-12-18）

按规划书 §9.2「约 1 MB 的常规 Markdown 目标为 2 秒内可阅读；大量图片及超大代码块单独测试」先测量、再决定是否优化。

### 10.1 方法与环境

- 新增 `scripts/bench-large-doc.mjs` + `npm run bench:large-doc`：先 `npm run build`，脚本用 Vite `preview` 提供**生产构建**，在真实 Chromium 中通过真实文件输入框载入夹具。
- 夹具：`/tmp/fox-large-doc-fixture.md`，**1,048,744 字节 / 522 节**；由标题、正文段落、粗体/斜体/链接/行内代码、列表与少量 3 行代码块组成，不含图片、Mermaid、KaTeX 或超大代码块（属于「常规 Markdown」）。
- 计时口径：页面侧 `performance.now()`，从选择文件前起算；「首个可读」= 阅读器 `.markdown-body` 中出现首个 `h1`；「全文完成」= 文末唯一标记 `基准终点标记` 出现在 DOM。另有 CDP `Performance` 域统计任务/脚本/布局时间、`longtask` 观测、`Storage.prototype.setItem` 大写入耗时与下一帧响应延迟。
- 测试机：Apple M5 / arm64 / macOS 26.7.3 / Node v22.23.4 / Chrome 159.0.8154.112；常规 3 次运行，另以 CDP 4× CPU 降速跑 2 次评估余量。报告：`/tmp/fox-large-doc-bench.json`、`/tmp/fox-large-doc-bench-throttled.json`。

### 10.2 实测结果

| 场景 | 首个可读（中位数） | 全文完成（中位数） | 长任务 | 脚本 / 布局时间 | 1 MB localStorage 写入 | 2 s 目标 |
| :--- | :---: | :---: | :---: | :--- | :---: | :---: |
| 正常速度（3 次：1205.5 / 1236.6 / 1183.5 ms） | **1205.5 ms** | 1206.1 ms | 2 次 / ~913 ms（最长 ~570 ms） | ~954 ms / ~126 ms | < 1 ms | ✅ PASS |
| 4× CPU 降速（2 次：4291.4 / 4509.9 ms） | 4509.9 ms | 4512.7 ms | 5 次 / ~3700 ms | ~3460 ms / ~560 ms | ~2–3 ms | ❌ FAIL（仅作余量探测） |

- 三个独立工具的耗时（Node SSR 直接测量同一份夹具）：`extractTocFromMarkdown` 1.7 ms、`computeContentHash` 1.4 ms、`buildDocumentId` 0.0 ms——不是瓶颈。
- 主要成本集中在一次性的 ReactMarkdown 解析 + React 提交（脚本 ~0.95 s）与布局（~0.13 s）；1 MB 内容同步写入 localStorage 仅 <1 ms（Chrome 实测），IndexedDB 写入为异步。
- 首个可读与全文完成时间几乎相同（差 <1 ms），即当前实现是一次性整体提交，没有渐进式渲染。渲染完成后下一帧延迟 3.7 ms，主线程恢复响应。

### 10.3 决策

- **暂不优化**：在本测试机上 1.05 MB 常规 Markdown 约 1.2 s 可读，低于 2 s 目标且留有约 40% 余量；开销可解释、无异常长任务堆积。
- 4× CPU 降速下为 4.5 s，说明余量有限：若「约定测试机」明显慢于本机（约 2.3 倍以上），需要重新评估。届时优先考虑渐进式/分段渲染（先呈现首屏正文，其余分片提交）或把非关键工作移出首屏关键路径；不会为此牺牲选区定位、锚点跳转与会话隔离。
- 本基准是手动工具，**不纳入 CI 硬门禁**（尚无约定的统一测试机）；大量图片与超大代码块按 §9.2 另行单独测试。
