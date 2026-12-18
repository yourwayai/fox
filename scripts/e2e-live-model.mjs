/**
 * Fox real-model end-to-end acceptance (manual / opt-in).
 *
 * Drives the real app in Chromium against a real OpenAI-compatible endpoint
 * (streaming, selection prompts, stop generation, model re-answer, Diff/Patch
 * adoption, send preview and error mapping). This script is NOT part of CI —
 * it needs a live endpoint and credentials.
 *
 * Configuration (env vars, or ~/.fox-e2e.env):
 *   FOX_E2E_BASE_URL   e.g. https://openrouter.ai/api/v1
 *   FOX_E2E_MODEL      e.g. openrouter/free
 *   FOX_E2E_API_KEY    provider key (never printed or written to the repo)
 *   FOX_E2E_MODEL_2    optional second model for "换模型重答"
 *
 * Usage:
 *   npm run e2e:live
 *   # or: node scripts/e2e-live-model.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const HOST = '127.0.0.1';
const VIEWPORT = { width: 1440, height: 900 };
const SAMPLE_PATH = path.resolve(process.cwd(), 'docs/USER_VALIDATION_SAMPLE.md');
const REPORT_PATH = process.env.FOX_E2E_REPORT || '/tmp/fox-live-model-report.json';

function loadEnvFile() {
  const file = path.join(os.homedir(), '.fox-e2e.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvFile();

const BASE_URL = process.env.FOX_E2E_BASE_URL || '';
const MODEL = process.env.FOX_E2E_MODEL || '';
const API_KEY = process.env.FOX_E2E_API_KEY || '';
const MODEL_2 = process.env.FOX_E2E_MODEL_2 || '';

if (!BASE_URL || !MODEL || !API_KEY) {
  console.error('Missing FOX_E2E_BASE_URL / FOX_E2E_MODEL / FOX_E2E_API_KEY (env or ~/.fox-e2e.env)');
  process.exit(1);
}

const results = [];
const pageErrors = [];
const chatRequests = [];

function record(name, ok, detail, ms) {
  results.push({ name, ok, detail, ms });
  const icon = ok ? '✓' : '✗';
  console.log(`  ${icon} ${name} (${ms}ms)${detail ? ` — ${detail}` : ''}`);
}

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    record(name, true, detail, Date.now() - t0);
    return detail;
  } catch (err) {
    record(name, false, err instanceof Error ? err.message : String(err), Date.now() - t0);
    throw err;
  }
}

function attachErrorTracking(page) {
  page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const allow = page.__allowConsoleErrors || [];
    if (allow.some((re) => re.test(text))) return;
    pageErrors.push(`console.error: ${text}`);
  });
  page.on('request', (req) => {
    if (!req.url().includes('/chat/completions')) return;
    let body = null;
    try {
      body = JSON.parse(req.postData() || 'null');
    } catch {
      body = null;
    }
    chatRequests.push({ url: req.url(), body });
  });
}

async function launchBrowser() {
  const attempts = [{ name: 'bundled chromium', options: {} }];
  if (process.platform === 'darwin') {
    attempts.push({ name: 'channel=chrome', options: { channel: 'chrome' } });
  }
  const errors = [];
  for (const attempt of attempts) {
    try {
      return await chromium.launch({ headless: true, ...attempt.options });
    } catch (err) {
      errors.push(`${attempt.name}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    }
  }
  throw new Error(`Unable to launch Chromium: ${errors.join(' | ')}`);
}

async function snapshot(page) {
  return page.evaluate(async () => {
    const { useAppStore } = await import('/src/store/useAppStore.ts');
    const s = useAppStore.getState();
    return {
      messages: s.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        status: m.status,
        errorMessage: m.errorMessage || null,
        modelName: m.modelName || null,
        quoteText: m.quote ? m.quote.text : null,
        incomplete: Boolean(m.incomplete),
      })),
      doc: s.activeDocument
        ? { id: s.activeDocument.id, name: s.activeDocument.name, content: s.activeDocument.content }
        : null,
      providerConfigs: s.providerConfigs.map((c) => ({
        id: c.id,
        name: c.name,
        model: c.model,
        baseUrl: c.baseUrl,
      })),
      activeConfigId: s.activeConfigId,
      foxEarState: s.foxEarState,
      pendingDomain: s.pendingDomainConfirm?.domain || null,
    };
  });
}

async function waitSnapshot(page, predicate, timeout = 150_000, interval = 200) {
  const deadline = Date.now() + timeout;
  let last = await snapshot(page);
  while (!predicate(last)) {
    if (Date.now() > deadline) {
      const lastMsg = last.messages[last.messages.length - 1];
      throw new Error(
        `Timed out waiting for store condition (ear=${last.foxEarState}, last=${JSON.stringify(
          lastMsg && { role: lastMsg.role, status: lastMsg.status, error: lastMsg.errorMessage, len: lastMsg.content.length }
        )})`
      );
    }
    await page.waitForTimeout(interval);
    last = await snapshot(page);
  }
  return last;
}

async function fillProviderForm(page, { name, baseUrl, model, apiKey, testConnection = false }) {
  const nameInput = page.getByPlaceholder('例如：DeepSeek 默认');
  await nameInput.waitFor({ timeout: 10_000 });
  await nameInput.fill(name);
  await page.getByPlaceholder('https://api.deepseek.com/v1').fill(baseUrl);
  await page.getByPlaceholder('deepseek-chat').fill(model);
  const keyInput = page.getByPlaceholder('sk-...');
  if (await keyInput.count()) {
    await keyInput.fill(apiKey);
  }
  let testText = null;
  if (testConnection) {
    await page.getByRole('button', { name: '测试连接' }).click();
    await page
      .getByText(/连接成功|HTTP \d+|网络异常|请求超时|接口不兼容|配置无效/)
      .first()
      .waitFor({ timeout: 90_000 });
    testText = await page.locator('body').innerText();
  }
  await page.getByRole('button', { name: '保存并使用' }).click();
  await page.waitForTimeout(300);
  return testText;
}

async function configureProvider(page, config, { testConnection = false, newConfig = true } = {}) {
  await page.locator('button[title="配置 AI 服务"]').click();
  await page.getByText('Fox 偏好设置').waitFor({ timeout: 10_000 });
  if (newConfig) {
    await page.getByRole('button', { name: '新建配置' }).click();
    await page.waitForTimeout(150);
  }
  await fillProviderForm(page, { ...config, testConnection });
}

async function selectParagraph(page, needle) {
  const ok = await page.evaluate((needle) => {
    const bodies = Array.from(document.querySelectorAll('.markdown-body')).filter(
      (el) => !el.closest('.chat-assistant-content')
    );
    const body = bodies[0];
    if (!body) return 'no reader markdown body';
    const blocks = Array.from(body.querySelectorAll('p, li, blockquote, td, h2, h3'));
    const target = blocks.find((el) => (el.textContent || '').includes(needle));
    if (!target) return `paragraph not found: ${needle}`;
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !(node.textContent || '').includes(needle)) node = walker.nextNode();
    if (!node) return 'text node not found';
    const range = document.createRange();
    range.selectNodeContents(target);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const rect = range.getBoundingClientRect();
    target.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        clientX: rect.left + Math.min(rect.width / 2, 200),
        clientY: rect.top + rect.height / 2,
      })
    );
    return 'ok';
  }, needle);
  assert.equal(ok, 'ok', `selectParagraph failed: ${ok}`);
  await page.locator('.selection-toolbar').waitFor({ timeout: 5000 });
}

async function sendQuestionAndWait(page, question, { expectDomainModal = false } = {}) {
  const before = await snapshot(page);
  const beforeCount = before.messages.length;

  const textarea = page.locator('textarea[placeholder^="围绕"]');
  await textarea.fill(question);
  await textarea.press('Enter');

  if (expectDomainModal) {
    await page.getByText('首次外发服务安全提示').waitFor({ timeout: 10_000 });
    const domain = (await snapshot(page)).pendingDomain;
    await page.getByRole('button', { name: '确认并发送' }).click();
    assert.ok(domain, 'domain confirm modal did not expose a pending domain');
  }

  const samples = [];
  let snap = await snapshot(page);
  const deadline = Date.now() + 150_000;
  while (true) {
    const last = snap.messages[snap.messages.length - 1];
    if (last && last.role === 'assistant') {
      samples.push(last.content.length);
      if (last.status === 'done' || last.status === 'error') break;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out waiting for assistant reply (ear=${snap.foxEarState}, last=${JSON.stringify(
          last && { status: last.status, len: last.content.length, error: last.errorMessage }
        )})`
      );
    }
    await page.waitForTimeout(200);
    snap = await snapshot(page);
  }
  return { snap, beforeCount, samples };
}

async function main() {
  const server = await createServer({
    server: { host: HOST, port: 0, strictPort: false },
    cacheDir: 'node_modules/.vite-e2e',
    logLevel: 'error',
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  assert.ok(port > 0, 'vite dev server failed to bind a port');
  const appUrl = `http://${HOST}:${port}/`;
  console.log(`  · Vite dev server: ${appUrl}`);
  console.log(`  · Endpoint: ${BASE_URL} · model: ${MODEL}${MODEL_2 ? ` · model2: ${MODEL_2}` : ''}`);

  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  page.__allowConsoleErrors = [/Failed to load resource.*(400|401|429)/];
  attachErrorTracking(page);

  const artifacts = { screenshots: [] };
  const shot = async (name) => {
    const file = `/tmp/fox-live-${name}.png`;
    await page.screenshot({ path: file, fullPage: false });
    artifacts.screenshots.push(file);
  };

  try {
    await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });

    // 1. Configure provider via UI + test connection + masked key -----------------
    await step('配置 AI 服务：填写 Base URL / 模型 / Key，测试连接成功并保存', async () => {
      await page.locator('button[title="配置 AI 服务"]').click();
      await page.getByText('Fox 偏好设置').waitFor({ timeout: 10_000 });
      await page.getByText('测试连接会发送一条短消息，可能产生少量费用').waitFor({ timeout: 5000 });
      await page.getByRole('button', { name: '新建配置' }).click();
      await page.waitForTimeout(150);
      const testText = await fillProviderForm(page, {
        name: 'OpenRouter Free',
        baseUrl: BASE_URL,
        model: MODEL,
        apiKey: API_KEY,
        testConnection: true,
      });
      assert.ok(
        testText && (testText.includes('连接成功') || testText.includes('服务正常')),
        `test connection did not succeed: ${(testText || '').match(/HTTP \d+[^\n]*|网络异常[^\n]*|请求超时[^\n]*|接口不兼容[^\n]*|连接成功[^\n]*/)?.[0] || 'no result text'}`
      );

      const snap = await snapshot(page);
      assert.equal(snap.providerConfigs.length, 1, 'provider config was not saved');
      assert.equal(snap.providerConfigs[0].model, MODEL);
      assert.ok(snap.activeConfigId, 'active config id not set');
      return `saved config "${snap.providerConfigs[0].name}" · model ${snap.providerConfigs[0].model}`;
    });

    await step('API Key 脱敏：重开设置显示 sk-•••••••• 且 DOM 不含明文', async () => {
      await page.locator('button[title="配置 AI 服务"]').click();
      await page.getByText('Fox 偏好设置').waitFor({ timeout: 10_000 });
      await page.getByText('脱敏占位').waitFor({ timeout: 5000 });
      const leak = await page.evaluate((secret) => {
        const html = document.documentElement.outerHTML;
        const inputs = Array.from(document.querySelectorAll('input')).map((i) => i.value || '');
        return html.includes(secret) || inputs.some((v) => v.includes(secret));
      }, API_KEY);
      assert.equal(leak, false, 'plaintext API key leaked into DOM');
      const masked = await page.evaluate(() => document.body.innerText.includes('sk-••••••••'));
      assert.ok(masked, 'masked key placeholder not shown');
      await page.getByRole('button', { name: '取消' }).click();
      await page.waitForTimeout(200);
      return 'masked placeholder shown · plaintext absent from DOM';
    });

    // 2. Load the validation sample ------------------------------------------------
    await step('加载验证样本 docs/USER_VALIDATION_SAMPLE.md', async () => {
      const buffer = fs.readFileSync(SAMPLE_PATH);
      await page.locator('input[type="file"][accept=".md,.markdown"]').setInputFiles({
        name: 'USER_VALIDATION_SAMPLE.md',
        mimeType: 'text/markdown',
        buffer,
      });
      const snap = await waitSnapshot(
        page,
        (s) => Boolean(s.doc && s.doc.name === 'USER_VALIDATION_SAMPLE.md' && s.doc.content.length > 500),
        20_000
      );
      await page.locator('.markdown-body').first().waitFor({ timeout: 10_000 });
      return `doc "${snap.doc.name}" · ${snap.doc.content.length} chars`;
    });

    // 3. First question (full document) + domain confirm + streaming ---------------
    let firstAnswerLen = 0;
    await step('全文提问：首次外发域名确认弹窗 → 真实流式回答', async () => {
      const { snap, samples } = await sendQuestionAndWait(page, '请用两句话概括这篇文档的主题。', {
        expectDomainModal: true,
      });
      const last = snap.messages[snap.messages.length - 1];
      assert.equal(last.role, 'assistant');
      assert.equal(last.status, 'done', `assistant status=${last.status} error=${last.errorMessage}`);
      assert.ok(last.content.length > 10, `assistant content too short: ${last.content.length}`);
      assert.equal(last.modelName, MODEL);
      assert.equal(last.quoteText, null);
      const distinct = new Set(samples).size;
      assert.ok(distinct > 2, `expected incremental streaming, saw ${distinct} distinct lengths: ${samples.slice(0, 20)}`);
      firstAnswerLen = last.content.length;
      const req = chatRequests[chatRequests.length - 1];
      assert.equal(req.body?.model, MODEL);
      assert.equal(req.body?.stream, true);
      assert.ok(
        req.body.messages.some((m) => m.content.includes('【文档正文】')),
        'full-doc payload missing document body'
      );
      await shot('01-full-doc-answer');
      return `status done · ${last.content.length} chars · ${distinct} streaming steps · payload stream=true`;
    });

    // 4. Selection question (解释) -------------------------------------------------
    await step('选区提问：划选第 1 节段落 → 工具条「解释」→ 流式回答带引用', async () => {
      const needle = '在长文档阅读工具中';
      await selectParagraph(page, needle);
      await page.locator('.selection-toolbar').getByRole('button', { name: '解释' }).click();
      const snap = await waitSnapshot(
        page,
        (s) => {
          const m = s.messages[s.messages.length - 1];
          return s.messages.length >= 4 && m.role === 'assistant' && (m.status === 'done' || m.status === 'error');
        }
      );
      const last = snap.messages[snap.messages.length - 1];
      const userMsgStored = snap.messages[snap.messages.length - 2];
      assert.equal(last.status, 'done', `status=${last.status} error=${last.errorMessage}`);
      assert.ok(last.content.length > 10, 'empty selection answer');
      assert.ok(
        userMsgStored.role === 'user' && userMsgStored.quoteText && userMsgStored.quoteText.includes('在长文档阅读工具中'),
        `quote missing on user message: ${JSON.stringify(userMsgStored && userMsgStored.quoteText)}`
      );
      assert.equal(snap.pendingDomain, null, 'domain modal should not reappear for remembered domain');
      const req = chatRequests[chatRequests.length - 1];
      const userMsg = req.body.messages[req.body.messages.length - 1];
      assert.ok(userMsg.content.includes('【选区原文】'), 'selection payload missing 【选区原文】');
      assert.ok(userMsg.content.includes('在长文档阅读工具中'), 'selection payload missing quoted text');
      assert.ok(!userMsg.content.includes('【文档正文】'), 'selection payload should not include full doc body');
      await shot('02-selection-answer');
      return `quote ${userMsgStored.quoteText.length} chars · answer ${last.content.length} chars · payload is selection-only`;
    });

    // 5. Send preview ("所见即所发") -------------------------------------------------
    await step('发送预览：选区加入提问后预览包含选区原文，且与实际发送一致', async () => {
      await selectParagraph(page, 'Fox 采用显式分段预算策略');
      await page.locator('.selection-toolbar').getByRole('button', { name: '加入提问' }).click();
      await page.getByText('范围：选区上下文').waitFor({ timeout: 5000 });
      await page.getByRole('button', { name: '发送预览' }).click();
      await page.getByText('本次发送内容预览').waitFor({ timeout: 10_000 });
      const previewText = await page.locator('body').innerText();
      assert.ok(previewText.includes('Fox 采用显式分段预算策略'), 'preview missing selection text');
      assert.ok(previewText.includes('选区'), 'preview missing selection scope marker');
      await shot('03-send-preview');
      await page.getByRole('button', { name: '关闭', exact: true }).click();
      await page.locator('button[title="移除本次引用"]').click();
      await page.waitForTimeout(200);
      return 'preview shows selection scope and quoted text';
    });

    // 6. Stop generation -----------------------------------------------------------
    await step('停止生成：流式输出中途点击「停止回答」→ 中断并保留部分内容', async () => {
      const textarea = page.locator('textarea[placeholder^="围绕"]');
      await textarea.fill('请用大约 600 字详细解释第 1 节的核心观点，并分 4 点说明。');
      await textarea.press('Enter');
      const deadline = Date.now() + 60_000;
      let snap = await snapshot(page);
      let caught = false;
      while (Date.now() < deadline) {
        const last = snap.messages[snap.messages.length - 1];
        if (last && last.role === 'assistant' && last.status === 'streaming' && last.content.length >= 12) {
          caught = true;
          break;
        }
        if (last && last.role === 'assistant' && (last.status === 'done' || last.status === 'error')) {
          break; // too fast to stop; will assert below
        }
        await page.waitForTimeout(80);
        snap = await snapshot(page);
      }
      assert.ok(caught, 'generation finished before it could be stopped');
      const stopBtn = page.locator('button[title="停止回答"]');
      await stopBtn.waitFor({ timeout: 5000 });
      await stopBtn.click();
      const afterStop = await waitSnapshot(
        page,
        (s) => {
          const m = s.messages[s.messages.length - 1];
          return m.role === 'assistant' && m.status === 'done';
        },
        15_000,
        100
      );
      const last = afterStop.messages[afterStop.messages.length - 1];
      const partialLen = last.content.length;
      assert.ok(partialLen >= 12, `partial content lost: ${partialLen}`);
      assert.equal(last.incomplete, true, 'stopped answer must be marked incomplete');
      assert.notEqual(afterStop.foxEarState, 'generating');
      await page.getByText('回答未完成（已手动停止）').waitFor({ timeout: 5000 });
      await page.waitForTimeout(1200);
      const later = await snapshot(page);
      const laterLast = later.messages[later.messages.length - 1];
      assert.equal(laterLast.content.length, partialLen, 'content kept growing after stop');
      assert.ok(laterLast.content !== '（未返回内容）', 'stop produced empty fallback');
      assert.equal(laterLast.incomplete, true, 'incomplete marker must survive re-render');
      await shot('04-stopped-generation');
      return `stopped at ${partialLen} chars · marked incomplete · no further growth`;
    });

    // 7. Regenerate with another model ---------------------------------------------
    if (MODEL_2) {
      await step('换模型重答：配置第二个模型并重新生成回答', async () => {
        await configureProvider(page, {
          name: 'OpenRouter Free 2',
          baseUrl: BASE_URL,
          model: MODEL_2,
          apiKey: API_KEY,
        });
        let snap = await snapshot(page);
        assert.equal(snap.providerConfigs.length, 2, 'second provider config not saved');
        const assistantMsgs = snap.messages.filter((m) => m.role === 'assistant' && m.status === 'done');
        const target = assistantMsgs[assistantMsgs.length - 1];
        assert.ok(target, 'no assistant message to regenerate');
        const bubble = page.locator('.chat-assistant-content').last();
        await bubble.hover();
        await bubble.locator('button[title="换模型重新生成本条回答"]').click();
        await page.getByText('选择模型重新回答').waitFor({ timeout: 5000 });
        await page
          .locator('div.fox-pop-in button')
          .filter({ hasText: MODEL_2 })
          .first()
          .click();
        // Wait for the regenerated answer to finish (retry once if the free
        // endpoint stalls before streaming any content).
        let finalSnap;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            finalSnap = await waitSnapshot(
              page,
              (s) => {
                const m = s.messages[s.messages.length - 1];
                return m.role === 'assistant' && m.status === 'done' && m.modelName === MODEL_2 && m.id !== target.id;
              },
              90_000
            );
            break;
          } catch (err) {
            if (attempt === 1) throw err;
            const stop = page.locator('button[title="停止回答"]');
            if (await stop.count()) await stop.click();
            await page.waitForTimeout(500);
            await page.locator('.chat-assistant-content').last().hover();
            await page.locator('.chat-assistant-content').last().locator('button[title="换模型重新生成本条回答"]').click();
            await page.getByText('选择模型重新回答').waitFor({ timeout: 5000 });
            await page.locator('div.fox-pop-in button').filter({ hasText: MODEL_2 }).first().click();
          }
        }
        const last = finalSnap.messages[finalSnap.messages.length - 1];
        assert.equal(last.status, 'done');
        assert.equal(last.modelName, MODEL_2);
        assert.ok(last.content.length > 10, 'regenerated answer empty');
        assert.notEqual(last.id, target.id, 'message id did not change after regeneration');
        await shot('05-regenerated');
        return `regenerated with ${last.modelName} · ${last.content.length} chars`;
      });
    }

    // 8. Diff / Patch adoption + undo ----------------------------------------------
    await step('Diff / Patch 采纳：选区「修改建议」→ 对比弹窗 → 应用到文档 → 撤销恢复', async () => {
      const beforeDoc = (await snapshot(page)).doc.content;
      await selectParagraph(page, 'Fox 采用显式分段预算策略');
      await page.locator('.selection-toolbar').getByRole('button', { name: '修改建议' }).click();

      let snap;
      let suggestion = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        snap = await waitSnapshot(
          page,
          (s) => {
            const m = s.messages[s.messages.length - 1];
            return m.role === 'assistant' && (m.status === 'done' || m.status === 'error');
          },
          150_000
        );
        const last = snap.messages[snap.messages.length - 1];
        assert.equal(last.status, 'done', `suggest-edit failed: ${last.errorMessage}`);
        if (/```markdown\s*\n[\s\S]+?```/.test(last.content)) {
          suggestion = last;
          break;
        }
        // Retry once more if the model did not return a fenced markdown block.
        await selectParagraph(page, 'Fox 采用显式分段预算策略');
        await page.locator('.selection-toolbar').getByRole('button', { name: '修改建议' }).click();
      }
      assert.ok(suggestion, 'model never returned a ```markdown suggestion block after 3 attempts');

      const msgBubble = page.locator('.chat-assistant-content').last();
      await msgBubble.hover();
      await msgBubble.locator('button[title="可视化对比原文差异并一键 Patch 回文档"]').click();
      await page.getByText('合并视图').waitFor({ timeout: 10_000 });
      const modalText = await page.locator('body').innerText();
      assert.ok(/Diff|差异|原文|修改后/.test(modalText), 'diff modal content missing');
      await shot('06-diff-modal');
      const applyBtn = page.getByRole('button', { name: /确认应用到文档|确认并 Patch 回源文件/ });
      await applyBtn.waitFor({ timeout: 5000 });
      assert.equal(await applyBtn.isDisabled(), false, 'apply button disabled (no diff changes)');
      await applyBtn.click();
      const undoBtn = page.getByRole('button', { name: '撤销上次 Patch' });
      await undoBtn.waitFor({ timeout: 10_000 });
      const afterDoc = (await snapshot(page)).doc.content;
      assert.notEqual(afterDoc, beforeDoc, 'document content unchanged after applying patch');
      const bannerText = await page.locator('body').innerText();
      assert.ok(
        /已更新当前文档视图|已应用 AI 修改建议/.test(bannerText),
        'patch notice banner not shown'
      );
      await shot('07-patch-applied');

      await undoBtn.click();
      await page.waitForTimeout(400);
      const restoredDoc = (await snapshot(page)).doc.content;
      assert.equal(restoredDoc, beforeDoc, 'undo did not restore original document');
      return `patch applied (${beforeDoc.length} → ${afterDoc.length} chars) · undo restored original`;
    });

    // 9. Error mapping: 401 bad key ------------------------------------------------
    await step('错误处理 401：无效 API Key 返回中文鉴权失败提示', async () => {
      await configureProvider(page, {
        name: 'Bad Key',
        baseUrl: BASE_URL,
        model: MODEL,
        apiKey: 'sk-invalid-test-key',
      });
      const textarea = page.locator('textarea[placeholder^="围绕"]');
      await textarea.fill('你好');
      await textarea.press('Enter');
      const snap = await waitSnapshot(
        page,
        (s) => {
          const m = s.messages[s.messages.length - 1];
          return m.role === 'assistant' && (m.status === 'error' || m.status === 'done');
        },
        60_000
      );
      const last = snap.messages[snap.messages.length - 1];
      assert.equal(last.status, 'error', `expected error status, got ${last.status}`);
      assert.ok(/鉴权失败/.test(last.errorMessage || ''), `unexpected error: ${last.errorMessage}`);
      await shot('08-error-401');
      return `error message: ${last.errorMessage}`;
    });

    // 10. Error mapping: 400 invalid model ------------------------------------------
    await step('错误处理 400：无效模型名返回服务错误提示（不崩溃）', async () => {
      await configureProvider(page, {
        name: 'Bad Model',
        baseUrl: BASE_URL,
        model: 'nonexistent/model-xyz',
        apiKey: API_KEY,
      });
      const textarea = page.locator('textarea[placeholder^="围绕"]');
      await textarea.fill('你好');
      await textarea.press('Enter');
      const snap = await waitSnapshot(
        page,
        (s) => {
          const m = s.messages[s.messages.length - 1];
          return m.role === 'assistant' && (m.status === 'error' || m.status === 'done');
        },
        60_000
      );
      const last = snap.messages[snap.messages.length - 1];
      assert.equal(last.status, 'error', `expected error status, got ${last.status}`);
      assert.ok(/服务返回错误 \(400\)|模型不存在/.test(last.errorMessage || ''), `unexpected error: ${last.errorMessage}`);
      await shot('09-error-400');
      return `error message: ${(last.errorMessage || '').slice(0, 120)}`;
    });
  } finally {
    await browser.close();
    await server.close();
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const report = {
    generatedAt: new Date().toISOString(),
    endpoint: BASE_URL,
    model: MODEL,
    model2: MODEL_2 || null,
    passed,
    failed,
    results,
    chatRequestCount: chatRequests.length,
    pageErrors,
    artifacts,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\n📊 Live model E2E: ${passed} passed, ${failed} failed (report: ${REPORT_PATH})`);
  if (pageErrors.length > 0) {
    console.error('\nUncaught page errors:');
    for (const e of pageErrors) console.error('  -', e);
    process.exitCode = 1;
  }
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  fs.writeFileSync(
    REPORT_PATH,
    JSON.stringify({ passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length + 1, results, error: String(err), pageErrors, artifacts: {} }, null, 2)
  );
  process.exitCode = 1;
});
