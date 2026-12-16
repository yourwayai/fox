# Fox v0.2.0 线上回归测试与验收报告

> **测试日期**：2026-12-16  
> **测试目标**：[https://foxai.app.tc/](https://foxai.app.tc/)（线上 Web 部署）与 [GitHub Release v0.2.0](https://github.com/yourwayai/fox/releases/tag/v0.2.0)（提交 `b8d4d5e`）  
> **参照基准**：《[Fox_Markdown_AI_伴读工具项目规划书.md](Fox_Markdown_AI_伴读工具项目规划书.md)》第 9.1～9.3 节与 Phase C 交付特性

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

### 1. [P1 · 视觉可读性] 浅色模式下代码块未高亮 Token 文字极暗（暗底黑字）— ✅ 已修复（待线上重新部署）
- **现象**：在浅色模式（Light Mode）下，TypeScript 代码块背景为深色 `#1A1D24`，但未被 Prism 标记 `token` 类的标识符/类型名（如 `id`、`choices`、`delta`、`content`、`stream`、`Uint8Array`）继承了 `.markdown-body` 的深灰文字颜色 `#2D3139`，导致几乎无法辨认（深色模式下正常）。
- **根因定位**：[CodeBlock.tsx](file:///Users/milong/Google%20Drive/My%20Macbook%20Air/Fox/src/components/CodeBlock.tsx#L87-L94) 中降级分支（第 94 行）带有 `text-neutral-200`，但高亮分支（第 87 行 `<pre className="!bg-transparent !p-0 !m-0">`）缺少 `text-neutral-200`。
- **修复与验证**：已补充 `text-neutral-200` 并新增自动化断言（Test 18），本地生产预览浅色模式实测可读性恢复正常。

### 2. [P1 · 交互视觉] 划选浮动工具条靠近右边界时按钮文字竖向折行 — ✅ 已修复（待线上重新部署）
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
