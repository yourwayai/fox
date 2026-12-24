<p align="center">
  <img src="public/fox.png" width="100" alt="Fox" />
</p>

<h1 align="center">Fox</h1>

<p align="center">
  Markdown AI reading companion — read on the right, ask on the left, never lose your place.
</p>

<p align="center">
  <a href="https://foxai.app.tc/"><strong>🌐 Live Demo</strong></a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="README.md">简体中文</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="README_EN.md">English</a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="LICENSE">MIT License</a>
</p>

<br>

<p align="center">
  <img src="public/screenshot.png" width="820" alt="Fox Interface" />
</p>

<br>

## Why Fox

Most AI reading tools either slice your document into chunks before feeding it to a model, or overlay conversations on top of the original text. Fox takes a quieter approach: **the full document stays in the right pane, the conversation lives in the left**, each scrolling independently. Select a passage and Fox surfaces five preset lenses — explain, analogy, deep dive, code review, append to question — sending your query without shifting or flashing the reading view.

Fox is not locked to any provider. It ships with one-click presets for DeepSeek, OpenAI, and local Ollama, but any OpenAI-compatible endpoint works. **API keys are stored locally. Requests go straight to the endpoint you specify — no proxy, no telemetry.**

<br>

## Core Features

### Reading

**Split workspace** — Zed-style dual-pane layout. Asking a question never disrupts the right-side scroll position. Pixel-level position memory persists across document switches and reloads, with each document maintaining an isolated AI thread.

**Workspace folder tree** — Open any local folder or knowledge vault to browse Markdown files in a collapsible left sidebar tree with instant filtering, reading progress badges, and one-click document switching.

**Lightweight editing & AI Diff/Patch** — Stays in a **read-only sandbox** by default, with an optional `Read-Only / Edit` toggle offering a source + live split-preview editor (`Cmd/Ctrl+S`). Request AI rewrite suggestions from any selection or click `Diff & Apply` on any assistant reply to inspect a line-by-line diff and patch changes back to the source file with one-click undo.

**Multi-action selection** — Select text to surface a floating toolbar: built-in `✨ Explain` · `💡 Analogy` · `🔍 Deep Dive` · `⚡ Code Review` · `➕ Append`, fully extensible with custom user-defined prompt presets (translation, key bullet points, copyediting) in Settings. Unfamiliar terms inside AI replies can be selected again for recursive follow-up.

**Floating TOC & search** — Expandable multi-level outline drawer with live heading sync. `Cmd+F` in-document search with match counter, highlighting, and prev/next navigation.

**Keyboard navigation** — Desktop-grade keyboard shortcuts:
- `Cmd/Ctrl + O`: Quick open local Markdown file (native desktop dialog or web file picker)
- `Cmd/Ctrl + Shift + O`: Open a local folder as a workspace
- `Cmd/Ctrl + Shift + E`: Toggle Workspace sidebar
- `Cmd/Ctrl + B` or `Cmd/Ctrl + T`: Toggle Table of Contents (TOC) drawer
- `Cmd/Ctrl + ,`: Open Settings / Preferences
- `Cmd/Ctrl + L`: Seamless focus on the AI chat input
- `Enter` / `Cmd+Enter`: Send question; `Esc` layered dismiss hierarchy

**Reverse quote locator** — Click a quote card in the chat pane and the reader smoothly scrolls to the original passage with a pulse highlight for easy cross-reference.

### AI

**Multi-model management** — Save multiple provider configurations and switch freely. Each assistant bubble offers a "re-answer with another model" option for lightweight comparison.

**Key masking & Keychain vault** — Saved API keys are masked (`sk-••••••••1234`) with a deliberate "replace key" unlock flow. In desktop mode, keys are securely hosted in the OS native vault (macOS Keychain / OS Credential Manager) and isolated from web storage. All network requests connect directly to the model provider with zero telemetry.

**Transparent budget** — Live token progress bar plus multi-segment prompt preview (system directives / selection / history). Proactive warning when the budget is exceeded — no silent truncation.

**Domain privacy gate** — A confirmation modal appears the first time Fox connects to a new external domain, displaying the target host and payload summary.

**Image beacon protection** — Prevents untrusted Markdown files from logging your IP and reading activity via remote tracking pixels. External images are blocked behind an interactive confirmation card, with single-image loading, domain trust, and centralized revocation.

### Rendering

**KaTeX math** — Full support for inline `$E=mc^2$` and display-mode `$$...$$` equations.

**Mermaid diagrams** — Dynamically loaded flowcharts, sequence diagrams, and architecture diagrams with a one-click diagram/source toggle.

**Syntax highlighting** — Prism.js multi-language dark theme with language badges and one-click copy.

**Dark mode** — System / Light / Zed-charcoal, three presets.

### Mascot

A full-vector SVG fox companion. Its tail rises from -6° to +12° as reading progress moves from 0% to 100%; ears reflect AI state (relaxed / perked / pulsing / focused / folded); an outer ring rotates with scroll depth. Fully honors `prefers-reduced-motion`.

<br>

## Tech Stack

- **Desktop** — Tauri 2 (Rust 2024)
- **Frontend** — React 18 · TypeScript · Tailwind CSS
- **State** — Zustand
- **Markdown** — react-markdown · remark-gfm · rehype-slug
- **Math** — KaTeX　　**Diagrams** — Mermaid (dynamic chunks)　　**Highlighting** — Prism.js
- **Networking** — Native SSE + Tauri HTTP plugin (CORS-free on desktop)
- **Storage** — IndexedDB + localStorage async adapter layer

<br>

## Quickstart

> 🌐 **Try Online (No Install)**: [https://foxai.app.tc/](https://foxai.app.tc/) — runs directly in your browser; API keys stay local and requests go straight to your configured endpoint.

```bash
git clone https://github.com/yourwayai/fox.git
cd fox && npm install
```

**Web** — no Rust required, instant HMR:

```bash
npm run dev
```

**Desktop** — requires the Rust toolchain:

```bash
npm run tauri:dev      # development
npm run tauri:build    # production bundle (needs TAURI_SIGNING_PRIVATE_KEY for updater signing)
npm run tauri:build:unsigned # local/CI bundle without updater signing
npm run bundle:dmg     # package a built macOS .dmg (run tauri:build or tauri:build:unsigned first)
npm run notarize:macos # sign & notarize macOS app/DMG via xcrun notarytool
```

**Tests** — 35 unit/contract cases (`npm test`), 13 real-Chromium browser scenarios (`npm run e2e`), and 8 Rust backend tests (`npm run test:rust`) covering TOC parsing, doc IDs, viewport extraction, storage adapters (including real IndexedDB writes and delete cleanup), shortcuts, image beacon safety, custom prompt presets, Keychain contract with delete-on-clear sync, release manifest parity, workspace folder tree indexing, Markdown Diff/Patch, external-edit conflict protection and atomic writes, Mermaid SVG sanitization, notarization credential redaction, updater signing / release-feed contracts, bundle size budget, CI gate contracts, budget-trimmed history, request timeouts / error classification / HTTPS validation, bilingual dictionary coverage / language switching, controlled single-file reads and local image path containment, native smoke fixture contract, and narrow-pane / 390px mobile layout regressions:

```bash
npm test             # unit / contract cases
npm run e2e          # Playwright browser E2E (run npx playwright install chromium first)
npm run e2e:live     # real-model E2E acceptance (needs FOX_E2E_BASE_URL / MODEL / API_KEY; not part of CI)
npm run bench:large-doc # 1 MB Markdown readability benchmark (run npm run build first; not part of CI)
npm run test:rust    # Rust backend unit tests
npm run build:budget # gzip size budget check after a production build
```

<br>

## Design Principles

> **Read-only by default** — the reader starts in a read-only sandbox that never writes source files and blocks unsafe HTML / script execution; files are written only after you explicitly switch to Edit mode and save (or confirm a patch). Before writing, Fox detects external modifications and offers overwrite / reload / merge, and writes via a same-directory temp file + atomic rename so a failure never leaves a half-written file
>
> **Privacy first** — direct calls to user-specified endpoints, zero telemetry, zero proxy
>
> **What you see is what you send** — prompt preview reveals exactly what reaches the model

<br>

## Documentation

- [Project Planning Document](docs/Fox_Markdown_AI_伴读工具项目规划书.md) — Full product design, security guidelines, and roadmap
- [Todo List & Roadmap](docs/TODO.md) — Phase milestones and detailed task checklist
- [Bundle Size Budget](docs/BUNDLE_BUDGET.md) — gzip baseline and budget for entry / vendor / lazily loaded Mermaid chunks
- [macOS Signing & Notarization Guide](docs/APPLE_NOTARIZATION.md) — Developer ID & `notarytool` setup guide
- [Auto-Update Guide](docs/UPDATER.md) — Tauri Updater, GitHub Releases feed and signing-key management (Chinese)
- [Release SOP](docs/RELEASE_SOP.md) — version bump, tagging, builds, artifact checks and rollback (Chinese)

<br>

## Sponsors
The fox live demo (https://demo.fox-app.loc.cc/) runs on a server sponsored by Enzonic.
<p align="center">
<a href="https://enzonic.com"><strong>Powered by Enzonic</strong></a>
</p>
<br>

## License

This project is licensed under the [MIT License](LICENSE).
