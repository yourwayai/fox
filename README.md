<p align="center">
  <img src="public/fox.png" width="100" alt="Fox" />
</p>

<h1 align="center">Fox</h1>

<p align="center">
  Markdown AI 伴读工具 — 右侧读原文，左侧问 AI，彼此不干扰。
</p>

<p align="center">
  <a href="https://foxai.app.tc/"><strong>🌐 在线体验</strong></a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="README.md">简体中文</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="README_EN.md">English</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="LICENSE">MIT License</a>
</p>

<br>

<p align="center">
  <img src="public/screenshot.png" width="820" alt="Fox 界面截图" />
</p>

<br>

## 为什么是 Fox

大多数 AI 阅读工具要么把原文裁碎喂给模型，要么把对话覆盖在正文之上。Fox 选择一条更安静的路：**原文完整留在右栏，对话独立在左栏**，两侧各自滚动、互不打断。你划选一段文字，Fox 立刻弹出五种预设维度（解释、类比、推导、代码评审、追加提问），一键发送后右栏不跳、不闪、不丢位。

Fox 不绑定任何服务商。内置 DeepSeek、OpenAI 和本地 Ollama 三套一键预设，也可以自行填入任何 OpenAI 兼容端点。**API Key 只在本地存储，请求直达你指定的服务端点，零中间代理、零遥测。**

<br>

## 核心功能

### 阅读

**分栏伴读** — Zed 风格双栏布局。提问时右侧阅读位置纹丝不动，支持像素级滚动位置记忆与跨文档恢复。每份文档绑定独立 AI 会话，互不串扰。

**文件夹工作区** — 支持打开本地文件夹 / 知识库，在可折叠左侧边栏以树形目录递归索引 Markdown 文档，支持快速过滤、展开/折叠、阅读进度提示与一键切换阅读。

**轻量编辑与 AI 差异采纳** — 默认保持「只读沙箱」安全隔离；按需切换至「编辑」模式进行源码与双栏实时预览修改（`Cmd/Ctrl+S` 保存）。划选文字请求 AI `修改建议` 或点击回答底部的 `对比采纳`，可查看红绿行级差异并一键 Patch 回源文件（支持撤销）。

**划词多维预设** — 选中文字后弹出浮动工具条：内置 `✨ 解释` · `💡 类比` · `🔍 推导` · `⚡ 代码评审` · `➕ 加入提问`，并支持在设置中自定义任意 Prompt 扩展指令（如翻译、要点提炼、润色优化）。AI 回答中的陌生术语也可再次划词追问，层层递进。

**浮动大纲 & 搜索** — 右侧可展开多层级 TOC 抽屉，实时高亮当前章节。`Cmd+F` 文档内搜索支持计数、高亮与前后遍历。

**伴读快捷键** — 专为桌面伴读设计的快捷操作流：
- `Cmd/Ctrl + O`：快速打开本地 Markdown 文件（桌面原生对话框 / Web 自动适配）
- `Cmd/Ctrl + Shift + O`：打开本地文件夹作为知识库工作区
- `Cmd/Ctrl + Shift + E`：展开 / 收起工作区侧边栏
- `Cmd/Ctrl + B` 或 `Cmd/Ctrl + T`：展开 / 收起大纲抽屉 (TOC)
- `Cmd/Ctrl + ,`：呼出偏好设置
- `Cmd/Ctrl + L`：无缝聚焦左栏提问输入框
- `Enter` / `Cmd+Enter`：快捷发送提问；`Esc` 多层级防抖后退与失焦

**引用反向定位** — 点击左栏聊天中的引用卡片，右侧文档平滑滚入原文位置并脉冲高亮，方便比对验证。

### AI

**多模型配置** — 保存多套模型配置并随时切换。每条 AI 回答气泡底部可选择其他已保存模型重新生成（`换模型重答`），轻量横向对比。

**密钥脱敏与安全托管** — 已保存 API Key 自动掩码呈现（`sk-••••••••1234`），需主动确认“更换密钥”方可编辑；桌面模式接入操作系统原生钥匙串（macOS Keychain / OS Vault）硬件级安全托管，彻底脱离网页明文存储层；所有网络请求直连模型服务商，绝不上报云端。

**透明预算** — Token 实时进度条 + Prompt 多段拆解预览（系统指令 / 选区 / 历史）。超出预算主动预警，杜绝静默截断。

**域名隐私确认** — 首次向新外部域名发请求时弹出确认弹窗，显示目标主机与载荷摘要，支持一键信任。

**外链图片防信标闸门** — 防范外部文档通过图片信标（Image Beacon）隐式探测 IP 与阅读行为。未信任域名的远程图片默认拦截并展示防护占位条，支持单次放行、信任域名与设置中心集中解绑。

### 渲染

**KaTeX 数学公式** — 行内 `$E=mc^2$` 与独立块 `$$...$$` 完整支持。

**Mermaid 图表** — 动态按需加载流程图、时序图、架构图，支持一键切换图表与源码视图。

**代码高亮** — Prism.js 多语言深色主题 + 语言徽章 + 一键复制。

**深色模式** — 系统跟随 / 浅色 / Zed 质感深灰，三档切换。

### 吉祥物

全矢量 SVG 狐狸伴读形象。尾巴随阅读进度 0 → 100% 从 -6° 收拢到 +12° 舒展，耳朵映射 AI 状态（放松 / 竖耳 / 微动 / 专注 / 低垂），外圈光环跟随阅读百分比旋转。完整支持 `prefers-reduced-motion`。

<br>

## 技术栈

- **桌面** — Tauri 2 (Rust 2024)
- **前端** — React 18 · TypeScript · Tailwind CSS
- **状态** — Zustand
- **Markdown** — react-markdown · remark-gfm · rehype-slug
- **公式** — KaTeX　　**图表** — Mermaid (动态分块)　　**高亮** — Prism.js
- **网络** — 原生 SSE + Tauri HTTP 插件 (桌面端绕过 CORS)
- **存储** — IndexedDB + localStorage 异步适配层

<br>

## 快速开始

> 🌐 **在线体验（免安装）**：[https://foxai.app.tc/](https://foxai.app.tc/) — 打开浏览器即可使用，API Key 仅存本地，直连你配置的模型服务端点。

```bash
git clone https://github.com/yourwayai/fox.git
cd fox && npm install
```

**Web** — 免 Rust 依赖，秒级热更新：

```bash
npm run dev
```

**桌面端** — 需要 Rust 工具链：

```bash
npm run tauri:dev      # 开发调试
npm run tauri:build    # 生产打包（需 TAURI_SIGNING_PRIVATE_KEY，用于自动更新签名）
npm run tauri:build:unsigned # 本地/CI 免更新签名打包
npm run bundle:dmg     # 封装已构建的 macOS .dmg（先运行 tauri:build 或 tauri:build:unsigned）
npm run notarize:macos # macOS Developer ID 签名与 notarytool 公证（需配置证书凭据）
```

**测试** — 35 项单元 / 契约用例（`npm test`）、13 个真实 Chromium 浏览器场景（`npm run e2e`）与 8 项 Rust 后端测试（`npm run test:rust`）共同覆盖 TOC 解析、文档 ID、视口截取、存储适配（含真实 IndexedDB 写入与删除清理）、全局快捷键、图片防信标、自定义伴读指令、Keychain 凭据契约与清空后删除同步、版本一致性、工作区目录树索引、Diff/Patch 引擎、外部编辑冲突保护与原子写入、Mermaid 安全清洗、公证凭据脱敏、自动更新签名 / 发布通道契约、Bundle 体积预算、CI 门禁契约、历史预算裁剪与请求超时 / 错误分类 / HTTPS 校验、中英双语词典覆盖率与语言切换、单文件受控读取与本地图片路径越界拦截、原生桌面 smoke 夹具契约，以及窄分栏顶栏与 390px 移动端布局：

```bash
npm test            # 单元 / 契约用例
npm run e2e         # Playwright 浏览器 E2E（需先 npx playwright install chromium）
npm run e2e:live    # 真实模型端到端验收（需配置 FOX_E2E_BASE_URL / MODEL / API_KEY，不随 CI 运行）
npm run bench:large-doc # 1 MB Markdown 可读性基准（需先 npm run build，不随 CI 运行）
npm run test:rust   # Rust 后端单元测试
npm run build:budget # 生产构建后的 gzip 体积预算校验
```

<br>

## 设计原则

> **默认只读，慎写原文** — 阅读器默认处于「只读沙箱」，不写入任何源文件，并禁用危险 HTML / 脚本执行；仅当用户主动切换到「编辑」模式并保存（或确认 Patch）时才会写回源文件，写回前检测外部修改并支持「覆盖 / 重新载入 / 合并」三选一，写入采用同目录临时文件 + 原子替换，避免半截文件
>
> **隐私优先** — 直连用户端点，零遥测、零中间代理
>
> **所见即所发** — Prompt 预览透视实际发送内容，拒绝黑盒

<br>

## 文档

- [项目规划书](docs/Fox_Markdown_AI_伴读工具项目规划书.md) — 完整产品设计、安全红线与路线图
- [任务清单与演进规划](docs/TODO.md) — 阶段里程碑与详细待办清单 (Todo List)
- [生产包体积基线与预算](docs/BUNDLE_BUDGET.md) — 首屏 / vendor / Mermaid 懒加载 chunk 的 gzip 基线与门禁预算
- [macOS 签名与公证指南](docs/APPLE_NOTARIZATION.md) — Developer ID 证书与 `notarytool` 自动化公证配置说明
- [自动更新配置与发布指南](docs/UPDATER.md) — Tauri Updater、GitHub Releases 通道与签名密钥管理
- [发版 SOP](docs/RELEASE_SOP.md) — 版本号、标签、三平台构建、产物核对与回滚

<br>

## 赞助
fox 在线演示（https://demo.fox-app.loc.cc/）运行在 Enzonic 赞助服务器上。
<p align="center">
<a href="https://enzonic.com"><strong>Powered by Enzonic</strong></a>
</p>
<br>

## 开源协议

本项目采用 [MIT License](LICENSE) 开源协议。
