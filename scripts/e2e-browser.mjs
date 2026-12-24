/**
 * Fox browser E2E smoke suite (Task 21).
 *
 * Boots the real Vite dev server, drives the real application in Chromium
 * through Playwright, and verifies the five user-facing guarantees that the
 * unit suite can only check at the source/contract level:
 *
 *   1. Mermaid security   — malicious diagram payloads render inert (no
 *                           script, event handlers, javascript: links, or
 *                           external CSS/SVG beacons; no request to tracker host).
 *   2. Remote image gate  — external Markdown images are blocked by default
 *                           and produce zero network requests to the image host.
 *   3. API key masking    — a saved key is shown masked and never appears in the
 *                           DOM or in the settings input after reopening.
 *   4. Workspace boundary — web folder imports keep only Markdown files and
 *                           drop ignored dirs (node_modules / .git / dist).
 *   5. Edit save          — entering edit mode, typing, saving shows the save
 *                           notice, updates the document, and never fires a
 *                           native disk write in browser (sandbox) mode.
 *
 * Usage:
 *   npm run e2e                 # uses bundled Chromium, falls back to `channel: chrome`
 *   PW_CHANNEL=chrome npm run e2e
 *   PW_BROWSER_PATH=/path/to/chrome npm run e2e
 *
 * In CI: `npx playwright install --with-deps chromium` then `npm run e2e`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const HOST = '127.0.0.1';
const VIEWPORT = { width: 1440, height: 900 };

// Test fixtures -----------------------------------------------------------------

const MERMAID_PAYLOAD_DOC = [
  '# Mermaid security fixture',
  '',
  '```mermaid',
  'flowchart TD',
  'A["<img src=x onerror=alert(1)>"]',
  'click A "javascript:alert(1)" "Run"',
  '```',
  '',
].join('\n');

const REMOTE_IMAGE_DOC = [
  '# Remote image fixture',
  '',
  '![tracker-pixel](https://tracker.example/pixel.svg)',
  '',
].join('\n');

const LOCAL_IMAGE_DOC = [
  '# Local image fixture',
  '',
  '![local-ok](./images/local-only.png)',
  '',
  '![local-escape](../../outside/secret.png)',
  '',
  '![local-absolute](/etc/passwd)',
  '',
].join('\n');

const EDIT_DOC = [
  '# Edit save fixture',
  '',
  'Original paragraph.',
  '',
].join('\n');

const SECRET_KEY = 'sk-e2e-secret-ABCD1234WXYZ';
const MASKED_KEY = 'sk-••••••••WXYZ';

// Process-wide tracking so a leak in one scenario fails loudly.

const pageErrors = [];

function attachErrorTracking(page, label) {
  page.on('pageerror', (err) => {
    pageErrors.push(`[${label}] pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Scenario-specific expected noise is tracked per page via
      // `page.__allowConsoleErrors` (set before the scenario runs).
      const allow = page.__allowConsoleErrors || [];
      if (allow.some((re) => re.test(text))) return;
      pageErrors.push(`[${label}] console.error: ${text}`);
    }
  });
}

async function launchBrowser() {
  const channel = process.env.PW_CHANNEL;
  const executablePath = process.env.PW_BROWSER_PATH;
  const attempts = [];

  if (executablePath) {
    attempts.push({ name: `PW_BROWSER_PATH=${executablePath}`, options: { executablePath } });
  } else if (channel) {
    attempts.push({ name: `channel=${channel}`, options: { channel } });
  } else {
    attempts.push({ name: 'bundled chromium', options: {} });
    if (process.platform === 'darwin') {
      attempts.push({ name: 'channel=chrome (macOS fallback)', options: { channel: 'chrome' } });
    } else {
      attempts.push({ name: 'channel=chrome (fallback)', options: { channel: 'chrome' } });
    }
  }

  const errors = [];
  for (const attempt of attempts) {
    try {
      const browser = await chromium.launch({ headless: true, ...attempt.options });
      console.log(`  · browser: ${attempt.name} (${browser.version()})`);
      return browser;
    } catch (err) {
      errors.push(`${attempt.name}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    }
  }
  throw new Error(
    `Unable to launch Chromium for E2E.\n${errors.map((e) => `  - ${e}`).join('\n')}\n` +
      'Run "npx playwright install chromium" or set PW_CHANNEL=chrome / PW_BROWSER_PATH.'
  );
}

async function newScenarioContext(browser, baseUrl, label, viewport = VIEWPORT) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  attachErrorTracking(page, label);
  await page.addInitScript(() => {
    window.__foxE2EDialogs = 0;
    window.alert = () => {
      window.__foxE2EDialogs += 1;
    };
  });
  // All scenarios in this suite are pure client-side; never let a stray
  // request escape to a real external host.
  await page.route('**/*', (route) => {
    const url = route.request().url();
    const isLocal = url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:');
    if (isLocal) return route.continue();
    return route.abort();
  });
  return { context, page };
}

function findFileInputs(page) {
  return {
    single: page.locator('input[type="file"][accept=".md,.markdown"]'),
    folder: page.locator('input[type="file"][webkitdirectory]'),
  };
}

// Layout scenarios need precise pane widths / message state that would be
// tedious to produce through the UI. Seed the app's real Zustand store from
// the dev-served module rather than mocking the DOM.
async function seedStore(page, patch) {
  await page.evaluate(async (patch) => {
    const { useAppStore } = await import('/src/store/useAppStore.ts');
    useAppStore.setState(patch);
  }, patch);
  await page.waitForTimeout(350);
}

function box(page, selector) {
  return page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      x: r.x, y: r.y, width: r.width, height: r.height, right: r.right,
      scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
      display: cs.display, text: (el.textContent || '').slice(0, 80),
    };
  }, selector);
}

/// Scenario 1 — Mermaid security ------------------------------------------------

async function scenarioMermaidSecurity(browser, baseUrl) {
  const { context, page } = await newScenarioContext(browser, baseUrl, 'mermaid');
  const externalRequests = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(baseUrl) && !url.startsWith('data:') && !url.startsWith('blob:')) {
      externalRequests.push(url);
    }
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });

    const { single } = findFileInputs(page);
    await single.setInputFiles({
      name: 'mermaid-security.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(MERMAID_PAYLOAD_DOC, 'utf-8'),
    });

    // The file bar shows the new document name.
    await page.getByText('mermaid-security.md').first().waitFor({ timeout: 10_000 });

    // Mermaid renders asynchronously through a dynamic import + sanitize pass.
    // Wait until an SVG appears inside the Mermaid block (or the block falls
    // back to "syntax error" source view, which also means nothing executed).
    const mermaidBlock = page.locator('[class*="my-4"][class*="rounded-xl"]', { hasText: 'MERMAID' }).first();
    await mermaidBlock.waitFor({ timeout: 20_000 });

    // Mermaid renders asynchronously inside the markdown body. Wait until a
    // diagram SVG is present (some KaTeX icons also emit <svg>, so scope the
    // wait to the rendered body and exclude tiny icon SVGs).
    await page.waitForFunction(
      () => {
        const body = document.querySelector('.markdown-body');
        if (!body) return false;
        const bigSvg = Array.from(body.querySelectorAll('svg')).some((svg) => {
          const rect = svg.getBoundingClientRect();
          return rect.width >= 40 && rect.height >= 40;
        });
        return bigSvg || body.innerText.includes('语法尚未闭合');
      },
      { timeout: 30_000 }
    );

    const findings = await page.evaluate(() => {
      const body = document.querySelector('.markdown-body');
      if (!body) return { ok: false, reason: 'markdown body missing' };
      const svgRoots = Array.from(body.querySelectorAll('svg')).filter((svg) => {
        const rect = svg.getBoundingClientRect();
        return rect.width >= 40 && rect.height >= 40;
      });
      for (const root of svgRoots) {
        if (root.querySelector('script, foreignObject, iframe, object, embed, image')) {
          return { ok: false, reason: 'active/external-content element inside rendered SVG' };
        }
        for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
          for (const attr of Array.from(el.attributes)) {
            if (/^on/i.test(attr.name)) {
              return { ok: false, reason: `event attribute survived: ${attr.name}` };
            }
            if (/^(?:href|xlink:href)$/i.test(attr.name) && /^\s*(?:javascript|vbscript|data):/i.test(attr.value)) {
              return { ok: false, reason: `dangerous URL survived in ${attr.name}: ${attr.value}` };
            }
          }
        }
        if (root.outerHTML.includes('tracker.example')) {
          return { ok: false, reason: 'external beacon URL survived in rendered SVG' };
        }
      }
      // The script tag payload must never exist as an executable node.
      if (body.querySelector('script')) return { ok: false, reason: 'script element inside rendered markdown' };
      return { ok: true, svgCount: svgRoots.length };
    });
    assert.ok(findings.ok, `Mermaid sanitization failed: ${findings.reason || 'unknown'}`);
    assert.ok(findings.svgCount >= 1, 'expected at least one sanitized Mermaid SVG to render');

    // No dialogs were triggered (onerror / click javascript: payload).
    const dialogs = await page.evaluate(() => window.__foxE2EDialogs || 0).catch(() => 0);
    assert.equal(dialogs, 0, 'malicious payload must not open alert()');
    assert.deepEqual(
      externalRequests.filter((u) => !u.startsWith(baseUrl)),
      [],
      `Mermaid document must not cause external network requests, got: ${externalRequests.join(', ')}`
    );
  } finally {
    await context.close();
  }
}

/// Scenario 2 — Remote image gate ----------------------------------------------

async function scenarioRemoteImageGate(browser, baseUrl) {
  const { context, page } = await newScenarioContext(browser, baseUrl, 'remote-image');
  // Expected in this scenario: the aborted tracker request logs
  // "Failed to load resource" once the user opts in. The gate card renders
  // phrasing content (spans) inside the <p> react-markdown wraps images in,
  // so no validateDOMNesting warning is allowed here anymore.
  page.__allowConsoleErrors = [/Failed to load resource: net::ERR_FAILED/];
  const imageRequests = [];
  page.on('request', (req) => {
    if (/tracker\.example/i.test(req.url())) imageRequests.push(req.url());
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });

    const { single } = findFileInputs(page);
    await single.setInputFiles({
      name: 'remote-image.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(REMOTE_IMAGE_DOC, 'utf-8'),
    });

    await page.getByText('remote-image.md').first().waitFor({ timeout: 10_000 });

    // Blocked-by-default gate card is shown with hostname badge and actions.
    await page.getByText('外链图片已拦截').waitFor({ timeout: 10_000 });
    await page.getByText('防信标追踪').waitFor({ timeout: 5_000 });
    await page.getByText('tracker.example').first().waitFor({ timeout: 5_000 });
    await page.getByRole('button', { name: '加载此图' }).waitFor({ timeout: 5_000 });
    await page.getByRole('button', { name: '信任域名' }).waitFor({ timeout: 5_000 });

    // Give the browser a beat: no <img> for the remote URL may be mounted and
    // no request may be issued while the gate is closed.
    await page.waitForTimeout(600);
    const mountedRemoteImages = await page.evaluate(() =>
      Array.from(document.querySelectorAll('img')).filter((img) => /tracker\.example/i.test(img.src)).length
    );
    assert.equal(mountedRemoteImages, 0, 'blocked remote image must not mount an <img> element');
    assert.deepEqual(imageRequests, [], `blocked remote image must not issue network requests, got: ${imageRequests.join(', ')}`);

    // The user explicitly opts in for one image: the gate unmounts and the
    // document issues the request. Our catch-all route aborts it, so the gate
    // then shows its "load failed" fallback — the expected UX when offline.
    await page.getByRole('button', { name: '加载此图' }).click();
    await page.getByText('外链图片加载失败').waitFor({ timeout: 5_000 });
    await page.waitForFunction(() => !document.body.innerText.includes('外链图片已拦截'), {
      timeout: 5_000,
    });
    assert.equal(imageRequests.length, 1, `expected exactly one attempted request after opt-in, got ${imageRequests.length}`);
  } finally {
    await context.close();
  }
}

/// Scenario 2b — Local image guard ---------------------------------------------

async function scenarioLocalImageGuard(browser, baseUrl) {
  const { context, page } = await newScenarioContext(browser, baseUrl, 'local-image');
  const localImageRequests = [];
  page.on('request', (req) => {
    const url = req.url();
    if (/local-only\.png|outside\/secret\.png|etc\/passwd/i.test(url)) localImageRequests.push(url);
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });

    const { single } = findFileInputs(page);
    await single.setInputFiles({
      name: 'local-image.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(LOCAL_IMAGE_DOC, 'utf-8'),
    });
    await page.getByText('local-image.md').first().waitFor({ timeout: 10_000 });

    // All three local references must render the safe placeholder; none may
    // create an <img> or trigger a network request in browser (web) mode.
    await page.waitForFunction(
      () => (document.body.innerText.match(/已拦截本地图片/g) || []).length >= 3,
      { timeout: 10_000 }
    );
    await page.waitForTimeout(400);

    const mountedLocalImages = await page.evaluate(() =>
      Array.from(document.querySelectorAll('img')).filter((img) =>
        /local-only\.png|secret\.png|etc\/passwd/i.test(img.getAttribute('src') || img.src || '')
      ).length
    );
    assert.equal(mountedLocalImages, 0, 'unvalidated local paths must never mount an <img>');
    assert.deepEqual(
      localImageRequests,
      [],
      `blocked local images must not issue network requests, got: ${localImageRequests.join(', ')}`
    );
    const bodyText = await page.locator('body').innerText();
    assert.ok(!bodyText.includes('外链图片已拦截'), 'local paths must not be mislabeled as remote images');
  } finally {
    await context.close();
  }
}

/// Scenario 3 — API key masking ------------------------------------------------

async function scenarioApiKeyMasking(browser, baseUrl) {
  const { context, page } = await newScenarioContext(browser, baseUrl, 'api-key');
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });

    // Open settings via the gear icon (stable title selector).
    await page.locator('button[title="配置 AI 服务"]').click();
    await page.getByPlaceholder('sk-...').waitFor({ timeout: 10_000 });

    // Type the secret and save.
    await page.getByPlaceholder('sk-...').fill(SECRET_KEY);
    await page.getByRole('button', { name: '保存并使用' }).click();

    // Settings closed; reopen to verify the masked placeholder state.
    await page.locator('button[title="配置 AI 服务"]').click();
    await page.getByText('脱敏占位').waitFor({ timeout: 10_000 });
    await page.getByText(MASKED_KEY).first().waitFor({ timeout: 5_000 });
    await page.getByRole('button', { name: '更换密钥' }).waitFor({ timeout: 5_000 });

    // Nothing in the visible DOM (or input values) may contain the full key.
    const domLeak = await page.evaluate((secret) => {
      const html = document.documentElement.outerHTML;
      const inputs = Array.from(document.querySelectorAll('input')).map((i) => i.value || '');
      return html.includes(secret) || inputs.some((v) => v.includes(secret));
    }, SECRET_KEY);
    assert.equal(domLeak, false, 'plaintext API key leaked into the DOM while masked');

    // The masked field must show only the safe shape, not the middle of the key.
    const settingsText = await page.locator('body').innerText();
    assert.ok(settingsText.includes('脱敏占位'), 'masked placeholder badge missing');
    assert.ok(!settingsText.includes('ABCD1234'), 'middle segment of the API key leaked into text');

    // Closing and reopening the page (fresh load, same storage) keeps the mask.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });
    await page.locator('button[title="配置 AI 服务"]').click();
    await page.getByText('脱敏占位').waitFor({ timeout: 10_000 });
    const leakAfterReload = await page.evaluate(
      (secret) => document.documentElement.outerHTML.includes(secret),
      SECRET_KEY
    );
    assert.equal(leakAfterReload, false, 'plaintext API key leaked into the DOM after reload');

    // "更换密钥" unlocks the input, but it starts empty — again no plaintext prefill.
    await page.getByRole('button', { name: '更换密钥' }).click();
    const newKeyInput = page.getByPlaceholder('sk-...');
    await newKeyInput.waitFor({ timeout: 5_000 });
    const prefilled = await newKeyInput.inputValue();
    assert.equal(prefilled, '', 'replacing the key must not prefill the plaintext secret');
  } finally {
    await context.close();
  }
}

/// Scenario 4 — Workspace boundary (web folder import) ---------------------------

async function scenarioWorkspaceBoundary(browser, baseUrl) {
  const { context, page } = await newScenarioContext(browser, baseUrl, 'workspace');
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });

    // Build a virtual folder through DataTransfer so webkitRelativePath is set.
    await page.evaluate(() => {
      const files = [
        ['docs-kb/README.md', '# Knowledge Base Root\n\nRoot readme body.\n'],
        ['docs-kb/guide/intro.markdown', '# Guide Intro\n\nGuide body.\n'],
        ['docs-kb/guide/notes.txt', 'plain text should be ignored\n'],
        ['docs-kb/node_modules/pkg/README.md', '# Ignored dependency readme\n'],
        ['docs-kb/.git/README.md', '# Ignored git readme\n'],
        ['docs-kb/dist/README.md', '# Ignored dist readme\n'],
        ['docs-kb/assets/logo.png', 'not-a-markdown'],
      ];
      const dt = new DataTransfer();
      for (const [rel, content] of files) {
        const file = new File([content], rel.split('/').pop(), {
          type: rel.endsWith('.png') ? 'image/png' : 'text/markdown',
        });
        Object.defineProperty(file, 'webkitRelativePath', { value: rel });
        dt.items.add(file);
      }
      const input = document.querySelector('input[type="file"][webkitdirectory]');
      if (!input) throw new Error('folder input missing');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Workspace root + total count (2 valid Markdown files).
    await page.getByText('docs-kb').first().waitFor({ timeout: 10_000 });
    const badge = page.locator('span.text-\\[10px\\]', { hasText: '2' }).first();
    await badge.waitFor({ timeout: 10_000 });

    await page.waitForTimeout(300);
    const bodyText = await page.locator('body').innerText();

    // Valid markdown files are indexed; non-markdown + ignored dirs are not.
    assert.ok(bodyText.includes('README.md'), 'root README.md should be listed');
    assert.ok(bodyText.includes('guide'), 'guide folder should be listed');
    const forbidden = [
      'Ignored dependency readme',
      'Ignored git readme',
      'Ignored dist readme',
      'plain text should be ignored',
      'node_modules',
      '.git',
    ];
    for (const needle of forbidden) {
      assert.ok(!bodyText.includes(needle), `workspace boundary violated: "${needle}" leaked into the sidebar`);
    }

    // Count only the two valid files: README.md + guide/intro.markdown.
    const totalFromBadge = await badge.innerText();
    assert.equal(totalFromBadge.trim(), '2', `expected 2 markdown files, badge said ${totalFromBadge}`);
  } finally {
    await context.close();
  }
}

/// Scenario 5 — Edit + save (browser sandbox mode) --------------------------------

async function scenarioEditSave(browser, baseUrl) {
  const { context, page } = await newScenarioContext(browser, baseUrl, 'edit-save');
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });

    // In browser mode there is no Tauri bridge, so a stray native invoke would
    // throw. Track it if it ever happens.
    await page.evaluate(() => {
      window.__foxInvokeCalls = [];
      const original = window.__TAURI_INTERNALS__;
      window.__TAURI_INTERNALS__ = {
        invoke: (...args) => {
          window.__foxInvokeCalls.push(args[0]);
          return Promise.reject(new Error('browser sandbox: no native invoke'));
        },
      };
      window.__foxRestoreTauri = () => {
        window.__TAURI_INTERNALS__ = original;
      };
    });

    const { single } = findFileInputs(page);
    const editDocName = 'edit-save-e2e.md';
    await single.setInputFiles({
      name: editDocName,
      mimeType: 'text/markdown',
      buffer: Buffer.from(EDIT_DOC, 'utf-8'),
    });
    await page.getByText(editDocName).first().waitFor({ timeout: 10_000 });

    // Enter edit mode via the read-only toggle button. The ChatPanel also has
    // a textarea, so select the editor by its placeholder.
    await page.getByRole('button', { name: '只读' }).click();
    const textarea = page.getByPlaceholder('在此轻量编辑 Markdown 原文… (Tab 缩进 · Cmd/Ctrl+S 保存)');
    await textarea.waitFor({ timeout: 5_000 });
    assert.equal(await textarea.inputValue(), EDIT_DOC, 'edit draft should start from the document content');

    // Browser mode: no filePath -> "保存更改" (session save, not disk write).
    const saveBtn = page.getByRole('button', { name: '保存更改' });
    await saveBtn.waitFor({ timeout: 5_000 });

    // Modify the source and save.
    await textarea.fill(`${EDIT_DOC}Appended by E2E edit mode.\n`);
    await saveBtn.click();

    // Save notice appears and the saved content is reflected in the document.
    await page.getByText('已更新当前文档视图').waitFor({ timeout: 5_000 });

    // Leaving edit mode shows the updated rendered document.
    await page.getByRole('button', { name: '完成' }).click();
    await page.getByText('Appended by E2E edit mode.').waitFor({ timeout: 10_000 });

    // Re-entering edit mode loads the saved content as the draft again.
    await page.getByRole('button', { name: '只读' }).click();
    await textarea.waitFor({ timeout: 5_000 });
    const reopenedDraft = await textarea.inputValue();
    assert.ok(
      reopenedDraft.includes('Appended by E2E edit mode.'),
      're-entering edit mode must reload the saved session content'
    );

    // No native disk write was attempted in browser mode.
    const invokes = await page.evaluate(() => window.__foxInvokeCalls || []);
    assert.deepEqual(invokes, [], `browser mode must not invoke native commands, got: ${invokes.join(', ')}`);
  } finally {
    await context.close();
  }
}

/// Scenario 6 — Chat header at a narrow pane (Task 15 / P2 layout #3) ----------

async function scenarioChatHeaderLayout(browser, baseUrl) {
  const { context, page } = await newScenarioContext(
    browser, baseUrl, 'chat-header-layout', { width: 1280, height: 800 }
  );
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('.fox-chat-header').waitFor({ timeout: 20_000 });
    await seedStore(page, {
      splitRatio: 0.35,
      isWorkspaceOpen: true,
      workspace: { rootPath: '/vault', totalFiles: 12, nodes: [] },
      providerConfigs: [
        { id: 'cfg', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test',
          model: 'deepseek-chat-long-model-name', contextBudget: 4096 },
      ],
      activeConfigId: 'cfg',
      foxEarState: 'ready',
      messages: [
        { id: 'm1', role: 'user', content: 'Question', createdAt: Date.now(), status: 'done' },
        { id: 'm2', role: 'assistant', content: 'Answer', createdAt: Date.now(), status: 'done' },
      ],
    });

    const header = await box(page, '.fox-chat-header');
    const mascot = await box(page, '[title="点击快速聚焦提问框"]');
    const status = await box(page, '.fox-mascot-state');
    const modelBadge = await box(page, '.fox-chat-model-badge');
    const actions = await page.evaluate(() => {
      const r = document.querySelector('.fox-chat-header').lastElementChild.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    });

    assert.ok(header.width < 400, `chat pane should be narrow, got ${header.width}px`);
    assert.ok(status.display !== 'none' && status.width > 40, 'status badge must stay legible');
    assert.equal(modelBadge.width, 0, 'long model badge collapses before it can squeeze the mascot');
    assert.ok(mascot.right <= actions.left + 1, `mascot overlaps actions: ${mascot.right} > ${actions.left}`);
    assert.ok(status.right <= actions.left + 1, 'status badge must not be covered by the actions');
    assert.ok(header.scrollWidth <= header.clientWidth + 1, 'chat header must not overflow its pane');
  } finally {
    await context.close();
  }
}

/// Scenario 7 — Reader header with workspace + edit mode (Task 15 / P2 #4) -----

async function scenarioReaderHeaderLayout(browser, baseUrl) {
  const { context, page } = await newScenarioContext(
    browser, baseUrl, 'reader-header-layout', { width: 1280, height: 800 }
  );
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('.fox-reader-header').waitFor({ timeout: 20_000 });
    const longName = '一个非常非常长的文档标题用来挤压顶栏.md';
    await seedStore(page, {
      splitRatio: 0.55,
      isWorkspaceOpen: true,
      workspace: { rootPath: '/vault', totalFiles: 12, nodes: [] },
      isEditMode: true,
      activeDocument: {
        id: 'long-title', name: longName, content: '# Long title\n\nbody\n',
        contentHash: 'abc', scrollProgress: 0, scrollTop: 0,
      },
    });

    const header = await box(page, '.fox-reader-header');
    const docButton = await box(page, 'button[title="点击切换最近打开的文档"]');
    const editButton = await box(page, '.fox-reader-header button[title*="编辑"]');
    const actions = await page.evaluate(() => {
      const r = document.querySelector('.fox-reader-header').lastElementChild.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    });

    assert.ok(header.width < 500, `reader pane should be narrow, got ${header.width}px`);
    assert.ok(header.scrollWidth <= header.clientWidth + 1, 'reader header must not overflow its pane');
    assert.ok(docButton.width >= 60 && docButton.text.includes('非常'), 'document title must remain visible');
    assert.ok(editButton.right <= actions.left + 1, 'edit toggle overlaps the right action group');
    assert.ok(actions.right <= header.right + 1, 'right action group must stay inside the header');

    // The recent-docs menu lives outside the clipped header row: it must
    // still be able to escape the container instead of being cut off.
    await page.locator('button[title="点击切换最近打开的文档"]').click();
    const menu = await box(page, '.doc-dropdown');
    assert.ok(menu && menu.height > 40, 'recent-docs dropdown must open');
    assert.ok(menu.right <= 1280, 'dropdown must stay within the viewport');
  } finally {
    await context.close();
  }
}

/// Scenario 8 — Mobile tab switch + remote image gate wrapping (Task 15 / #5) --

async function scenarioMobileTabLayout(browser, baseUrl) {
  const { context, page } = await newScenarioContext(
    browser, baseUrl, 'mobile-tab-layout', { width: 390, height: 844 }
  );
  // react-markdown wraps a standalone image in <p>; the gate card renders
  // phrasing content (spans), so no console allowlist is needed here.
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('.markdown-body').first().waitFor({ timeout: 20_000 });
    const { single } = findFileInputs(page);
    await single.setInputFiles({
      name: 'mobile-gate.md', mimeType: 'text/markdown',
      buffer: Buffer.from(REMOTE_IMAGE_DOC, 'utf-8'),
    });
    await page.getByText('外链图片已拦截').waitFor({ timeout: 10_000 });

    const state = () => page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      panes: [...document.querySelectorAll('[data-fox-mobile-pane]')].map((e) => ({
        name: e.dataset.foxMobilePane,
        display: getComputedStyle(e).display,
        width: e.getBoundingClientRect().width,
      })),
      buttons: [...document.querySelectorAll('button')]
        .filter((b) => /加载此图|信任域名|全部放行/.test(b.textContent || ''))
        .map((b) => {
          const r = b.getBoundingClientRect();
          return { text: b.textContent.trim(), height: r.height, scrollWidth: b.scrollWidth, clientWidth: b.clientWidth };
        }),
      navDisplay: getComputedStyle(document.querySelector('nav[aria-label="移动端视图切换"]')).display,
    }));

    let s = await state();
    assert.equal(s.scrollW, 390, 'mobile layout must not scroll horizontally');
    assert.equal(s.navDisplay, 'flex', 'mobile tab bar must be visible');
    assert.equal(s.panes.find((p) => p.name === 'reader').display, 'flex', 'reader is the default mobile pane');
    assert.equal(s.panes.find((p) => p.name === 'chat').display, 'none', 'chat must not squeeze the reader on a phone');
    assert.ok(s.buttons.length >= 2, 'remote image gate must be rendered');
    for (const b of s.buttons) {
      assert.ok(b.height <= 34, `${b.text} wrapped vertically (${b.height}px tall)`);
      assert.ok(b.scrollWidth <= b.clientWidth + 2, `${b.text} text was clipped`);
    }

    const tabs = page.locator('nav[aria-label="移动端视图切换"] button');
    await tabs.nth(0).click();
    s = await state();
    assert.equal(s.panes.find((p) => p.name === 'chat').display, 'flex', '对话 tab must show the chat pane');
    assert.equal(s.panes.find((p) => p.name === 'reader').display, 'none');

    await tabs.nth(1).click();
    s = await state();
    assert.equal(s.panes.find((p) => p.name === 'reader').display, 'flex', '阅读 tab must return to the reader');
    assert.equal(s.panes.find((p) => p.name === 'chat').display, 'none');
  } finally {
    await context.close();
  }
}

/// Scenario 9 — Spec alignment: HTTPS rule, fee hint, history trimming, stop marker ---

async function scenarioSpecAlignment(browser, baseUrl) {
  const { context, page } = await newScenarioContext(
    browser, baseUrl, 'spec-alignment', { width: 1280, height: 800 }
  );
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('.fox-chat-header').waitFor({ timeout: 20_000 });

    const longOld = '历史长文'.repeat(200);
    const now = Date.now();
    await seedStore(page, {
      activeDocument: {
        id: 'doc_spec_alignment',
        name: 'spec-alignment.md',
        content: '# 规格对齐测试\n\n短文档内容。',
        contentHash: 'hash_spec_alignment',
        scrollProgress: 0,
        scrollTop: 0,
      },
      readingProgress: 0,
      docScopeMode: 'full_doc',
      activeQuote: null,
      draftQuestion: '请继续说明',
      isPreviewOpen: false,
      providerConfigs: [
        {
          id: 'cfg_spec',
          name: 'Spec Provider',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-spec-test',
          model: 'spec-model',
          contextBudget: 1024,
        },
      ],
      activeConfigId: 'cfg_spec',
      foxEarState: 'ready',
      messages: [
        { id: 'h1', role: 'user', content: '早期问题一', createdAt: now - 6, status: 'done' },
        { id: 'h2', role: 'assistant', content: longOld, createdAt: now - 5, status: 'done' },
        { id: 'h3', role: 'user', content: '早期问题二', createdAt: now - 4, status: 'done' },
        { id: 'h4', role: 'assistant', content: longOld, createdAt: now - 3, status: 'done' },
        {
          id: 'h5',
          role: 'user',
          content: '最近问题',
          createdAt: now - 2,
          status: 'done',
          historyTotalCount: 4,
          historyTrimmedCount: 2,
        },
        { id: 'h6', role: 'assistant', content: '最近回答', createdAt: now - 1, status: 'done' },
      ],
    });

    // 1) Sent message marks the trimmed history range
    await page.getByText('历史已按预算裁剪：省略早期 2 条（共 4 条）').waitFor({ timeout: 5000 });

    // 2) Prompt preview shows the budget-trimmed history notice
    await page.getByRole('button', { name: '发送预览' }).click();
    await page.getByText('本次发送内容预览').waitFor({ timeout: 5000 });
    const modalText = await page.locator('body').innerText();
    assert.ok(
      modalText.includes('已省略最早的') && modalText.includes('历史: '),
      `preview modal missing trimmed history notice: ${modalText.slice(0, 300)}`
    );
    await page.getByRole('button', { name: '关闭' }).click();

    // 3) Settings: fee hint, HTTPS rule with inline error (no alert), loopback HTTP allowed
    await seedStore(page, { isSettingsOpen: true });
    await page.getByText('Fox 偏好设置').waitFor({ timeout: 5000 });
    await page.getByText('测试连接会发送一条短消息，可能产生少量费用').waitFor({ timeout: 5000 });
    await page.waitForFunction(() => {
      const el = document.querySelector('input[placeholder="例如：DeepSeek 默认"]');
      return Boolean(el && el.value && el.value.length > 0);
    }, { timeout: 5000 });

    const urlInput = page.getByPlaceholder('https://api.deepseek.com/v1');
    const modelInput = page.getByPlaceholder('deepseek-chat');
    await modelInput.fill('spec-model');
    await urlInput.fill('http://api.example.com/v1');
    await page.getByRole('button', { name: '保存并使用' }).click();
    await page.getByText(/远程服务必须使用 HTTPS/).waitFor({ timeout: 5000 });
    assert.equal(
      await page.getByText('Fox 偏好设置').isVisible(),
      true,
      'settings must stay open when a remote http:// URL is rejected'
    );

    await page.getByRole('button', { name: '测试连接' }).click();
    await page.getByText(/远程服务必须使用 HTTPS/).waitFor({ timeout: 5000 });

    await urlInput.fill('http://localhost:11434/v1');
    await page.getByRole('button', { name: '保存并使用' }).click();
    await page.getByText('Fox 偏好设置').waitFor({ state: 'hidden', timeout: 5000 });
    const savedConfigs = await page.evaluate(async () => {
      const { useAppStore } = await import('/src/store/useAppStore.ts');
      return useAppStore.getState().providerConfigs.map((c) => c.baseUrl);
    });
    assert.ok(
      savedConfigs.includes('http://localhost:11434/v1'),
      `loopback HTTP config should be saved, got ${JSON.stringify(savedConfigs)}`
    );

    // 4) Stopped answer keeps partial content and is visibly marked incomplete
    await seedStore(page, {
      messages: [
        { id: 'u_s', role: 'user', content: '解释一下', createdAt: now, status: 'done' },
        {
          id: 'a_s',
          role: 'assistant',
          content: '这是已经生成的部分回答。',
          createdAt: now + 1,
          status: 'done',
          incomplete: true,
          modelName: 'spec-model',
        },
      ],
    });
    const bubble = await page.locator('.chat-assistant-content').last().innerText();
    assert.ok(bubble.includes('这是已经生成的部分回答。'), 'partial content must stay visible');
    assert.ok(bubble.includes('回答未完成（已手动停止）'), 'incomplete badge missing');
    assert.ok(
      bubble.includes('模型服务端可能仍在继续生成并计费'),
      'server-side billing note missing'
    );
    assert.equal(
      await page.evaluate(() => window.__foxE2EDialogs),
      0,
      'validation must not use blocking alert()'
    );
  } finally {
    await context.close();
  }
}

/// Scenario — Mouse drag: splitter resizing + reader text selection -----------

async function scenarioMouseDrag(browser, baseUrl) {
  const { context, page } = await newScenarioContext(
    browser, baseUrl, 'mouse-drag', { width: 1440, height: 900 }
  );
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('.fox-chat-header').waitFor({ timeout: 20_000 });

    const chatWidth = () =>
      page.evaluate(() => {
        const el = document.querySelector('[data-fox-mobile-pane="chat"]');
        return el ? el.getBoundingClientRect().width : 0;
      });

    const before = await chatWidth();
    const divider = page.locator('[class*="cursor-col-resize"]').first();
    const db = await divider.boundingBox();
    assert.ok(db, 'splitter must be visible at desktop width');
    await page.mouse.move(db.x + db.width / 2, db.y + 120);
    await page.mouse.down();
    await page.mouse.move(db.x + 140, db.y + 120, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(120);

    const after = await chatWidth();
    assert.ok(
      after > before + 20,
      `splitter drag must widen the chat pane (${before}px -> ${after}px)`
    );

    // Drag-select inside the rendered document. This must keep working even
    // though the header above uses a deep window drag region.
    const paragraph = page.locator('.markdown-body p').first();
    await paragraph.waitFor({ timeout: 10_000 });
    const pb = await paragraph.boundingBox();
    assert.ok(pb && pb.width > 40, 'reader paragraph must be visible');
    const y = pb.y + Math.min(8, pb.height / 2);
    await page.mouse.move(pb.x + 4, y);
    await page.mouse.down();
    await page.mouse.move(pb.x + Math.min(220, pb.width - 6), y, { steps: 12 });
    await page.mouse.up();

    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    assert.ok(selected.trim().length > 0, 'dragging over reader text must create a selection');
  } finally {
    await context.close();
  }
}

/// Scenario — Unconfigured prompt opens the AI settings tab ------------------

async function scenarioUnconfiguredPrompt(browser, baseUrl) {
  const { context, page } = await newScenarioContext(
    browser, baseUrl, 'unconfigured-prompt', { width: 1280, height: 800 }
  );
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('.fox-chat-header').waitFor({ timeout: 20_000 });

    // Force the unconfigured state and leave the settings tab on "general" so
    // the click has to switch the tab, not merely reopen the last one.
    await seedStore(page, {
      providerConfigs: [],
      activeConfigId: null,
      foxEarState: 'unconfigured',
      isSettingsOpen: false,
      settingsTab: 'general',
    });

    const prompt = page.getByText('需配置 AI 服务').first();
    await prompt.waitFor({ timeout: 10_000 });
    await prompt.click();

    await page.getByText(/API Base URL/).first().waitFor({ timeout: 5_000 });
    const modelTabClass = await page
      .getByRole('button', { name: 'AI 模型与服务' })
      .getAttribute('class');
    assert.ok(
      modelTabClass?.includes('border-fox-orange'),
      'clicking the unconfigured prompt must activate the AI model tab'
    );
  } finally {
    await context.close();
  }
}

/// Scenario — English switch: whole UI renders in English and persists ----------

async function scenarioLanguageSwitch(browser, baseUrl) {
  const { context, page } = await newScenarioContext(
    browser, baseUrl, 'english-switch', { width: 1280, height: 800 }
  );
  const assertNoCjk = (text, where, allow = []) => {
    let cleaned = text;
    for (const token of allow) cleaned = cleaned.split(token).join('');
    const match = cleaned.match(/[\u4e00-\u9fff]+/);
    assert.equal(match, null, `${where} still contains Chinese text: "${match?.[0]}"`);
  };
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('.fox-chat-header').waitFor({ timeout: 20_000 });

    const now = Date.now();
    await seedStore(page, {
      activeDocument: {
        id: 'doc_i18n',
        name: 'i18n-fixture.md',
        content: '# English fixture\n\nHello **world** from the reader.',
        contentHash: 'hash_i18n_fixture',
        scrollProgress: 0,
        scrollTop: 0,
      },
      readingProgress: 0,
      docScopeMode: 'full_doc',
      activeQuote: null,
      draftQuestion: '',
      providerConfigs: [
        {
          id: 'cfg_i18n',
          name: 'I18n Provider',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-i18n-test',
          model: 'i18n-model',
          contextBudget: 8192,
        },
      ],
      activeConfigId: 'cfg_i18n',
      foxEarState: 'ready',
      messages: [
        { id: 'u_i18n', role: 'user', content: 'Summarize the fixture.', createdAt: now - 1, status: 'done' },
        {
          id: 'a_i18n',
          role: 'assistant',
          content: 'Assistant reply body.',
          createdAt: now,
          status: 'done',
          modelName: 'i18n-model',
        },
      ],
      isSettingsOpen: true,
      settingsTab: 'general',
    });

    // 1) Switch to English from Settings → Appearance & Privacy
    await page.getByText('Fox 偏好设置').waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: 'English' }).click();
    await page.getByText('Fox Preferences').waitFor({ timeout: 5000 });

    const settingsText = await page.locator('.fox-pop-in').innerText();
    for (const expected of [
      'Fox Preferences',
      'AI Model & Service',
      'Selection Actions',
      'Appearance & Privacy',
      'Interface language:',
      'Appearance theme:',
      'System',
      'Light',
      'Dark',
    ]) {
      assert.ok(settingsText.includes(expected), `settings modal missing English label "${expected}"`);
    }
    // The only Chinese left in the modal is the language button label itself.
    assertNoCjk(settingsText, 'settings modal (English)', ['中文']);

    // Selection actions tab: built-in labels and quick presets render in English
    await page.getByRole('button', { name: /Selection Actions/ }).click();
    await page.getByText('Selection toolbar actions').waitFor({ timeout: 5000 });
    const actionsText = await page.locator('.fox-pop-in').innerText();
    for (const expected of [
      'Selection toolbar actions',
      'Explain',
      'Analogy',
      'Deep Dive',
      'Review',
      'Popular action ideas',
      'Translate',
      'Key Points',
      'Polish',
    ]) {
      assert.ok(actionsText.includes(expected), `actions tab missing "${expected}"`);
    }
    assertNoCjk(actionsText, 'actions tab (English)', ['中文']);

    // 2) Close settings and verify the main shell, chat and reader render in English
    await seedStore(page, { isSettingsOpen: false, settingsTab: 'model' });
    const bodyText = await page.locator('body').innerText();
    for (const expected of ['Ready', 'Send preview', 'Assistant reply body.']) {
      assert.ok(bodyText.includes(expected), `main UI missing "${expected}"`);
    }
    assertNoCjk(bodyText, 'main UI (English)');

    const placeholder = await page.locator('textarea').first().getAttribute('placeholder');
    assert.match(placeholder || '', /Ask about this document/, `chat placeholder not English: ${placeholder}`);

    const readerHeaderVisible = await page.locator('.fox-reader-header').innerText();
    for (const expected of ['i18n-fixture.md', 'Read-only']) {
      assert.ok(readerHeaderVisible.includes(expected), `reader header missing "${expected}": ${readerHeaderVisible}`);
    }
    // Action labels / read badge are collapsed by container queries in the split
    // layout, so assert their text through textContent (titles are attributes).
    const readerHeaderAll = await page.locator('.fox-reader-header').textContent();
    for (const expected of ['0% read', 'Workspace', 'Find', 'Outline', 'Open file']) {
      assert.ok(readerHeaderAll?.includes(expected), `reader header missing "${expected}": ${readerHeaderAll}`);
    }
    assertNoCjk(readerHeaderAll || '', 'reader header (English)');

    // 3) Prompt preview modal: chrome, labels and assembled payload are English
    await page.getByRole('button', { name: 'Send preview' }).click();
    await page.getByText('Preview of content to send').waitFor({ timeout: 5000 });
    const previewText = await page.locator('.fox-pop-in').innerText();
    for (const expected of [
      'Preview of content to send',
      'System Directive',
      'Assembled Context & Question',
      'You are Fox, a calm, friendly',
      '[Reference document]',
      '[Send scope]: full document',
      'History: 2',
    ]) {
      assert.ok(previewText.includes(expected), `preview modal missing "${expected}"`);
    }
    assertNoCjk(previewText, 'prompt preview modal (English)');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByText('Preview of content to send').waitFor({ state: 'hidden', timeout: 5000 });

    // 4) Persistence: localStorage, <html lang>, document title; survives a reload
    const persisted = await page.evaluate(() => ({
      stored: localStorage.getItem('fox_language'),
      lang: document.documentElement.lang,
      title: document.title,
    }));
    assert.equal(persisted.stored, 'en', 'language choice must persist in localStorage');
    assert.equal(persisted.lang, 'en', '<html lang> must update');
    assert.equal(persisted.title, 'Fox · Markdown AI Reading Companion', 'document title must localize');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.fox-chat-header').waitFor({ timeout: 20_000 });
    await page.waitForFunction(
      () => document.documentElement.lang === 'en' && document.title.includes('Reading Companion'),
      { timeout: 5000 }
    );
    const reloadedText = await page.locator('body').innerText();
    assert.ok(
      reloadedText.includes('AI service required') && reloadedText.includes('Send preview'),
      `reloaded app must stay English: ${reloadedText.slice(0, 200)}`
    );
    assertNoCjk(reloadedText, 'reloaded main UI (English)');

    // 5) Switch back to Chinese from the same control
    await seedStore(page, { isSettingsOpen: true, settingsTab: 'general' });
    await page.getByText('Fox Preferences').waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: '中文' }).click();
    await page.getByText('Fox 偏好设置').waitFor({ timeout: 5000 });
    const restored = await page.evaluate(() => ({
      stored: localStorage.getItem('fox_language'),
      lang: document.documentElement.lang,
      title: document.title,
    }));
    assert.equal(restored.stored, 'zh');
    assert.equal(restored.lang, 'zh-CN');
    assert.equal(restored.title, 'Fox · Markdown AI 伴读助手');
  } finally {
    await context.close();
  }
}

// Runner -----------------------------------------------------------------------

async function main() {
  console.log('🧪 Fox browser E2E suite (Playwright/Chromium)\n');

  // Note: do NOT set `optimizeDeps.noDiscovery` here. A cold Vite server needs
  // its dependency pre-bundling pass so CJS packages (e.g. `debug`, imported by
  // Mermaid's dependency graph) are converted to ESM before the browser loads
  // them. The dev server warms up on the first request.
  const server = await createServer({
    server: { host: HOST, port: 0, strictPort: false },
    // Use an isolated cache dir so concurrent `npm test` (SSR) never races on
    // node_modules/.vite with the browser pre-bundling pass.
    cacheDir: 'node_modules/.vite-e2e',
    logLevel: 'error',
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  assert.ok(port > 0, 'vite dev server failed to bind a port');
  const baseUrl = `http://${HOST}:${port}/`;

  console.log(`  · Vite dev server: ${baseUrl}`);
  const browser = await launchBrowser();

  const scenarios = [
    ['Mermaid security: malicious diagram payload renders inert with no external requests', scenarioMermaidSecurity],
    ['Remote image gate: external images are blocked by default with zero network requests', scenarioRemoteImageGate],
    ['Local image guard: unvalidated local image paths render a placeholder with zero requests', scenarioLocalImageGuard],
    ['API key masking: saved key is shown masked and never leaks into the DOM', scenarioApiKeyMasking],
    ['Workspace boundary: folder import keeps only Markdown and drops ignored directories', scenarioWorkspaceBoundary],
    ['Edit save: edit mode saves to session, shows notice, and updates the document', scenarioEditSave],
    ['Chat header layout: narrow pane keeps mascot/status clear of action icons', scenarioChatHeaderLayout],
    ['Reader header layout: narrow pane keeps title and edit toggle clear of actions', scenarioReaderHeaderLayout],
    ['Mobile tab layout: single-pane 对话/阅读 switch and one-line image gate buttons', scenarioMobileTabLayout],
    ['Mouse drag: splitter resize and reader text selection', scenarioMouseDrag],
    ['Unconfigured prompt: mascot status opens the AI settings tab', scenarioUnconfiguredPrompt],
    ['Spec alignment: HTTPS rule, fee hint, trimmed history notice and stop marker', scenarioSpecAlignment],
    ['English switch: whole UI, modals, notices and presets render in English', scenarioLanguageSwitch],
  ];

  let passed = 0;
  let failed = 0;
  const startedAt = Date.now();

  try {
    for (const [name, fn] of scenarios) {
      const t0 = Date.now();
      try {
        await fn(browser, baseUrl);
        console.log(`  ✓ ${name} (${Date.now() - t0}ms)`);
        passed++;
      } catch (err) {
        console.error(`  ✗ ${name} (${Date.now() - t0}ms)`);
        console.error('   ', err instanceof Error ? err.stack || err.message : String(err));
        failed++;
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  console.log(`\n📊 E2E result: ${passed} passed, ${failed} failed (${Date.now() - startedAt}ms)`);
  if (pageErrors.length > 0) {
    console.error('\nUncaught page errors:');
    for (const e of pageErrors) console.error('  -', e);
    process.exitCode = 1;
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
