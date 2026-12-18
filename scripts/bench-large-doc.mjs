/**
 * Fox 1 MB Markdown readability benchmark (Planning Sec 9.2).
 *
 * Opens a ~1 MB "regular Markdown" document through the real file-input path
 * against the PRODUCTION build in Chromium and measures:
 *   - first readable content (first rendered heading in the reader pane)
 *   - full document rendered (unique final marker visible in the DOM)
 *   - synchronous localStorage writes (the 1 MB recent-doc content fallback)
 *   - long tasks / script / layout time from the CDP Performance domain
 *   - main-thread responsiveness (next animation frame after render)
 *
 * Run after `npm run build`:
 *   npm run bench:large-doc
 *   FOX_BENCH_RUNS=5 npm run bench:large-doc
 *
 * Results are written to /tmp/fox-large-doc-bench.json. This script only
 * measures; it does not assert the 2s target so regressions can be inspected.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';

const TARGET_BYTES = 1024 * 1024;
const REPORT_PATH = process.env.FOX_BENCH_REPORT || '/tmp/fox-large-doc-bench.json';
const RUNS = Math.max(1, Number(process.env.FOX_BENCH_RUNS || 3));
const CPU_THROTTLE = Math.max(1, Number(process.env.FOX_BENCH_CPU_THROTTLE || 1));
const FINAL_MARKER = '基准终点标记';
const FIXTURE_NAME = 'bench-1mb.md';

function generateFixture() {
  const lines = [
    '# 1 MB Markdown 可读性基准',
    '',
    '> 常规 Markdown 混合样例：标题、段落、粗体、斜体、链接、行内代码、列表与少量代码块。不含图片、Mermaid 或超大代码块。',
    '',
  ];
  let section = 0;
  const byteLength = () => Buffer.byteLength(lines.join('\n'), 'utf8');

  while (byteLength() < TARGET_BYTES) {
    section++;
    lines.push(`## 第 ${section} 节 · 常规文档段落`);
    lines.push('');
    for (let p = 0; p < 8; p++) {
      lines.push(
        `这是第 ${section} 节的第 ${p + 1} 段常规正文，用于验证 **粗体**、*斜体*、[文档链接](https://example.com/docs) 与 \`inline code\` 的混合渲染性能。段落中同时包含中文与 English words，以及数字 ${section * 10 + p}。`
      );
      lines.push('');
    }
    lines.push('- 列表项一：常规文本');
    lines.push('- 列表项二：**强调** 与 `代码`');
    lines.push('- 列表项三：普通描述结尾');
    lines.push('');
    if (section % 25 === 0) {
      lines.push('```ts', `const section = ${section};`, 'console.log(section);', '```', '');
    }
  }

  lines.push(`## ${FINAL_MARKER}`, '', '如果这一节已可见，说明文档全文渲染完成。', '');
  const content = lines.join('\n');
  return { content, buffer: Buffer.from(content, 'utf8'), sections: section };
}

async function launchBrowser() {
  const attempts = [];
  if (process.env.PW_BROWSER_PATH) {
    attempts.push({ name: `PW_BROWSER_PATH=${process.env.PW_BROWSER_PATH}`, options: { executablePath: process.env.PW_BROWSER_PATH } });
  } else if (process.env.PW_CHANNEL) {
    attempts.push({ name: `channel=${process.env.PW_CHANNEL}`, options: { channel: process.env.PW_CHANNEL } });
  } else {
    attempts.push({ name: 'bundled chromium', options: {} });
    if (process.platform === 'darwin') {
      attempts.push({ name: 'channel=chrome (macOS fallback)', options: { channel: 'chrome' } });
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
  throw new Error(`Unable to launch Chromium:\n${errors.map((e) => `  - ${e}`).join('\n')}`);
}

function metricDelta(before, after, name) {
  const a = before.metrics.find((m) => m.name === name)?.value ?? 0;
  const b = after.metrics.find((m) => m.name === name)?.value ?? 0;
  return Math.round((b - a) * 1000 * 100) / 100;
}

const p50 = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

async function main() {
  const distIndex = path.resolve('dist/index.html');
  assert.ok(fs.existsSync(distIndex), 'dist/ not found — run `npm run build` first');

  const fixture = generateFixture();
  fs.writeFileSync('/tmp/fox-large-doc-fixture.md', fixture.buffer);
  console.log('🧪 Fox 1 MB Markdown readability benchmark (Planning Sec 9.2)\n');
  console.log(`  · fixture: ${fixture.buffer.length} bytes · ${fixture.sections} sections · regular Markdown only`);
  console.log(`  · target: first readable content <= 2000 ms · CPU throttle ${CPU_THROTTLE}x\n`);

  const server = await preview({
    preview: { host: '127.0.0.1', port: 0, strictPort: false },
    logLevel: 'error',
  });
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  assert.ok(port > 0, 'vite preview failed to bind a port');
  const baseUrl = `http://127.0.0.1:${port}/`;
  console.log(`  · production preview: ${baseUrl}`);

  const browser = await launchBrowser();
  const results = [];

  try {
    for (let i = 1; i <= RUNS; i++) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      try {
        const page = await context.newPage();
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));
        page.on('console', (msg) => {
          if (msg.type() === 'error') pageErrors.push(msg.text());
        });

        // Record large synchronous writes and long tasks without touching app source.
        await page.addInitScript(() => {
          window.__foxBench = { marks: {}, writes: [], longtasks: [] };
          const originalSetItem = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            const t0 = performance.now();
            try {
              return originalSetItem.call(this, key, value);
            } finally {
              const ms = performance.now() - t0;
              if (ms > 2 || (typeof value === 'string' && value.length > 100000)) {
                window.__foxBench.writes.push({
                  key,
                  length: typeof value === 'string' ? value.length : 0,
                  ms: Math.round(ms * 100) / 100,
                });
              }
            }
          };
          try {
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                window.__foxBench.longtasks.push({
                  start: Math.round(entry.startTime),
                  duration: Math.round(entry.duration),
                });
              }
            }).observe({ entryTypes: ['longtask'] });
          } catch {
            // longtask unsupported — ignore
          }
        });

        await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
        await page.getByText('打开文件', { exact: false }).first().waitFor({ timeout: 20_000 });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Performance.enable');
        if (CPU_THROTTLE > 1) {
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
        }
        const before = await cdp.send('Performance.getMetrics');
        const tStartPage = await page.evaluate(() => performance.now());
        const tStartNode = Date.now();

        const input = page.locator('input[type="file"][accept=".md,.markdown"]');
        await input.setInputFiles({
          name: FIXTURE_NAME,
          mimeType: 'text/markdown',
          buffer: fixture.buffer,
        });
        const transferMs = Date.now() - tStartNode;

        await page.waitForFunction(
          (marker) => {
            const bench = window.__foxBench;
            const header = document.querySelector('.fox-reader-header');
            if (!bench.marks.header && header?.textContent?.includes('bench-1mb.md')) {
              bench.marks.header = performance.now();
            }
            const bodies = [...document.querySelectorAll('.markdown-body')];
            if (!bench.marks.first && bodies.some((el) => el.querySelector('h1'))) {
              bench.marks.first = performance.now();
            }
            if (!bench.marks.full && bodies.some((el) => el.textContent?.includes(marker))) {
              bench.marks.full = performance.now();
            }
            return Boolean(bench.marks.full);
          },
          FINAL_MARKER,
          { timeout: 120_000, polling: 50 }
        );

        const after = await cdp.send('Performance.getMetrics');
        const frameLatencyMs = await page.evaluate(
          () =>
            new Promise((resolve) => {
              const t0 = performance.now();
              requestAnimationFrame(() => resolve(Math.round((performance.now() - t0) * 100) / 100));
            })
        );
        const bench = await page.evaluate(() => window.__foxBench);
        const marks = bench.marks;

        const result = {
          run: i,
          fixtureBytes: fixture.buffer.length,
          transferMs,
          headerMs: Math.round((marks.header - tStartPage) * 100) / 100,
          firstReadableMs: Math.round((marks.first - tStartPage) * 100) / 100,
          fullRenderMs: Math.round((marks.full - tStartPage) * 100) / 100,
          frameLatencyMs,
          longTaskCount: bench.longtasks.length,
          longTaskTotalMs: bench.longtasks.reduce((sum, t) => sum + t.duration, 0),
          longestTaskMs: Math.max(0, ...bench.longtasks.map((t) => t.duration)),
          largeWrites: bench.writes.filter((w) => w.length > 100000),
          cdp: {
            taskDurationMs: metricDelta(before, after, 'TaskDuration'),
            scriptDurationMs: metricDelta(before, after, 'ScriptDuration'),
            layoutDurationMs: metricDelta(before, after, 'LayoutDuration'),
            recalcStyleDurationMs: metricDelta(before, after, 'RecalcStyleDuration'),
            jsHeapUsedMB:
              Math.round((after.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0) / 104857.6) / 10,
          },
          pageErrors,
        };
        results.push(result);
        console.log(
          `  run ${i}: first ${result.firstReadableMs} ms · full ${result.fullRenderMs} ms · ` +
            `long tasks ${result.longTaskCount} (${result.longTaskTotalMs} ms) · ` +
            `1MB localStorage write ${result.largeWrites[0]?.ms ?? 'n/a'} ms`
        );
        await cdp.detach();
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.httpServer.close(resolve));
  }

  const medianFirst = p50(results.map((r) => r.firstReadableMs));
  const medianFull = p50(results.map((r) => r.fullRenderMs));
  const report = {
    generatedAt: new Date().toISOString(),
    fixtureBytes: fixture.buffer.length,
    sections: fixture.sections,
    targetFirstReadableMs: 2000,
    cpuThrottle: CPU_THROTTLE,
    pass: medianFirst <= 2000,
    medianFirstReadableMs: medianFirst,
    medianFullRenderMs: medianFull,
    runs: results,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(
    `\n📊 median first readable ${medianFirst} ms (target <= 2000 ms: ${report.pass ? 'PASS' : 'FAIL'}) · ` +
      `median full render ${medianFull} ms\n  report: ${REPORT_PATH}`
  );
  if (!report.pass) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
