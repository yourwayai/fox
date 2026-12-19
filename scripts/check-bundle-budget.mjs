#!/usr/bin/env node
/**
 * Production bundle size budget (Task 22).
 *
 * Reads the Vite build output (`dist/`) and fails when:
 *   1. the entry chunk `index-*.js` exceeds its gzip budget,
 *   2. all JS preloaded with index.html (entry + `vendor-*`) exceeds its budget,
 *   3. any eagerly loaded chunk exceeds the eager chunk budget,
 *   4. any lazily loaded chunk (mermaid diagrams / elk / cytoscape, …) exceeds the lazy cap,
 *   5. the whole JS payload under dist/assets exceeds the total budget.
 *
 * Baseline numbers live in BUNDLE_BUDGET below and are recorded in
 * docs/BUNDLE_BUDGET.md. Run `npm run build` first, then `npm run build:budget`.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

/**
 * Budgets in KB of gzip (level 9 — the same measure `vite build` prints).
 * Baseline after Task 22: entry `index` ~105 KB, first-load JS ~272 KB,
 * largest eager chunk `vendor-katex` ~76 KB, largest lazy chunk `elk` ~451 KB,
 * total JS ~1.5 MB. Headroom is intentional: raise a budget in the same PR
 * that adds weight and update docs/BUNDLE_BUDGET.md — never silently.
 */
export const BUNDLE_BUDGET = {
  /** Entry chunk `index-*.js` (KB gz). */
  entryJsGz: 130,
  /** Entry + preloaded `vendor-*` JS chunks (KB gz). */
  firstLoadJsGz: 320,
  /** Any non-entry eagerly loaded JS chunk (e.g. vendor-*) (KB gz). */
  eagerChunkGz: 110,
  /** Any lazy chunk loaded on demand by mermaid / elk / cytoscape (KB gz). */
  lazyChunkGz: 500,
  /** All JS under dist/assets combined (KB gz). */
  totalJsGz: 1800,
  /**
   * Lazily loaded chunk name prefixes (mermaid's own dynamic-import graph).
   * Everything else in dist/assets is eager and held to eagerChunkGz.
   */
  lazyPrefixes: [
    'elk-',
    'mermaid.core-',
    'cynefin-',
    'cytoscape',
    'cose-bilkent-',
    'swimlanes-',
    'architectureDiagram-',
    'usecaseDiagram-',
    'sequenceDiagram-',
    'flowDiagram-',
    'stateDiagram-',
    'c4Diagram-',
    'ganttDiagram-',
    'classDiagram-',
    'erDiagram-',
    'journeyDiagram-',
    'gitGraphDiagram-',
    'mindmap-definition-',
    'pieDiagram-',
    'quadrantDiagram-',
    'requirementDiagram-',
    'sankeyDiagram-',
    'timeline-definition-',
    'vennDiagram-',
    'wardleyDiagram-',
    'xychartDiagram-',
    'blockDiagram-',
    'kanban-definition-',
    'ishikawaDiagram-',
    'infoDiagram-',
    'railroadDiagram-',
    'pegDiagram-',
    'ebnfDiagram-',
    'abnfDiagram-',
    'swimlanesDiagram-',
    'bpmnIcons-',
    'diagram-',
    'dagre-',
    'graph-',
    'd3-scale-',
    'sizeCapture-',
    'chunk-',
    'event-',
    'dist-js-',
  ],
};

const KB = 1024;
const fmt = (n) => `${(n / KB).toFixed(1)} KB`;

function gzipSize(buf) {
  return zlib.gzipSync(buf, { level: 9 }).length;
}

/** Parse dist/index.html for the entry script, modulepreloads and stylesheets. */
function readFirstLoad(distDir) {
  const htmlPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`dist/index.html not found at ${htmlPath} — run "npm run build" first`);
  }
  const html = fs.readFileSync(htmlPath, 'utf-8');
  const pick = (re) => [...html.matchAll(re)].map((m) => m[1]);
  const entry = pick(/<script[^>]+src="\/assets\/([^"]+)"/g);
  const preloads = pick(/rel="modulepreload"[^>]+href="\/assets\/([^"]+)"/g);
  const styles = pick(/rel="stylesheet"[^>]+href="\/assets\/([^"]+)"/g);
  return { entry, preloads, styles, all: [...new Set([...entry, ...preloads, ...styles])] };
}

/**
 * Evaluate a dist directory against BUNDLE_BUDGET.
 * Pure enough to unit-test: returns { ok, violations, report } and never exits.
 */
export function evaluateBundleBudget(distDir, budget = BUNDLE_BUDGET) {
  const assetsDir = path.join(distDir, 'assets');
  const firstLoad = readFirstLoad(distDir);
  const files = fs.readdirSync(assetsDir).filter((f) => /\.(js|css)$/.test(f));
  const rows = files.map((f) => {
    const buf = fs.readFileSync(path.join(assetsDir, f));
    return { f, raw: buf.length, gz: gzipSize(buf) };
  });
  const byName = new Map(rows.map((r) => [r.f, r]));

  const isLazy = (f) => budget.lazyPrefixes.some((prefix) => f.startsWith(prefix));
  const violations = [];

  // 1. Entry chunk (index-*.js).
  const entryJs = firstLoad.entry.filter((f) => f.endsWith('.js'));
  if (entryJs.length === 0) violations.push('no entry <script src> found in dist/index.html');
  for (const f of entryJs) {
    const r = byName.get(f);
    if (!r) {
      violations.push(`entry chunk ${f} listed in index.html but missing from dist/assets`);
      continue;
    }
    if (r.gz / KB > budget.entryJsGz) {
      violations.push(`entry chunk ${f} is ${fmt(r.gz)} gz > budget ${budget.entryJsGz} KB`);
    }
  }

  // 2. First-load JS (entry + modulepreloads).
  const firstLoadJs = firstLoad.all.filter((f) => f.endsWith('.js'));
  const firstLoadGz = firstLoadJs.reduce((s, f) => s + (byName.get(f)?.gz || 0), 0);
  if (firstLoadGz / KB > budget.firstLoadJsGz) {
    violations.push(
      `first-load JS is ${fmt(firstLoadGz)} gz (${firstLoadJs.length} chunks) > budget ${budget.firstLoadJsGz} KB`
    );
  }

  // 3. Per-chunk budgets: eager chunks vs. lazily loaded chunks.
  // The entry chunk has its own budget (entryJsGz, step 1); skip it here so it
  // is not double-penalized against the stricter eager cap meant for vendor chunks.
  const entryJsSet = new Set(entryJs);
  for (const r of rows) {
    if (r.f.endsWith('.css')) continue;
    if (entryJsSet.has(r.f)) continue;
    if (isLazy(r.f)) {
      if (r.gz / KB > budget.lazyChunkGz) {
        violations.push(`lazy chunk ${r.f} is ${fmt(r.gz)} gz > cap ${budget.lazyChunkGz} KB`);
      }
    } else if (r.gz / KB > budget.eagerChunkGz) {
      violations.push(`eager chunk ${r.f} is ${fmt(r.gz)} gz > budget ${budget.eagerChunkGz} KB`);
    }
  }

  // 4. Total JS payload.
  const jsRows = rows.filter((r) => r.f.endsWith('.js'));
  const totalJsGz = jsRows.reduce((s, r) => s + r.gz, 0);
  if (totalJsGz / KB > budget.totalJsGz) {
    violations.push(`total JS payload is ${fmt(totalJsGz)} gz (${jsRows.length} files) > budget ${budget.totalJsGz} KB`);
  }

  return {
    ok: violations.length === 0,
    violations,
    rows: [...rows].sort((a, b) => b.gz - a.gz),
    firstLoad,
    isLazy,
    firstLoadJs,
    firstLoadGz,
    jsRows,
    totalJsGz,
  };
}

function main() {
  const distDir = path.resolve(process.argv[2] || 'dist');
  const assetsDir = path.join(distDir, 'assets');
  if (!fs.existsSync(assetsDir)) {
    console.error(`✗ Bundle budget: ${assetsDir} not found. Run "npm run build" first.`);
    process.exit(1);
  }

  const result = evaluateBundleBudget(distDir);
  const { rows, firstLoad, isLazy, firstLoadJs, firstLoadGz, jsRows, totalJsGz, violations } = result;

  // Report top chunks by gzip size for visibility in CI logs.
  const top = rows.slice(0, 12);
  console.log('📦 Bundle budget check (gzip, level 9)');
  console.log('  Top chunks:');
  for (const r of top) {
    const tag = isLazy(r.f) ? 'lazy' : firstLoad.all.includes(r.f) ? 'first-load' : 'eager';
    console.log(`    ${r.f.padEnd(46)} ${(r.gz / KB).toFixed(1).padStart(7)} KB  [${tag}]`);
  }
  console.log(`  · first-load JS: ${firstLoadJs.length} chunks, ${fmt(firstLoadGz)} gz (budget ${BUNDLE_BUDGET.firstLoadJsGz} KB)`);
  console.log(`  · total JS: ${jsRows.length} files, ${fmt(totalJsGz)} gz (budget ${BUNDLE_BUDGET.totalJsGz} KB)`);

  if (violations.length > 0) {
    console.error('\n✗ Bundle budget exceeded:');
    for (const v of violations) console.error(`  - ${v}`);
    console.error('\nIf the growth is intentional, raise BUNDLE_BUDGET in scripts/check-bundle-budget.mjs and update docs/BUNDLE_BUDGET.md.');
    process.exit(1);
  }
  console.log('\n✓ Bundle budget OK');
}

// CLI entry: only run when executed directly, not when imported by tests.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
