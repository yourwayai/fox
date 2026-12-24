#!/usr/bin/env node
/**
 * Native desktop smoke-test helper (REPAIR_PLAYBOOK stage 4).
 *
 * Browser E2E cannot exercise Tauri capabilities, the asset protocol scope,
 * the OS Keychain or Rust IPC commands. The release checklist therefore keeps
 * a manual native smoke test (see docs/NATIVE_SMOKE_TEST.md). This script:
 *
 *   prepare       create the temporary fixture under the OS temp directory
 *   cleanup       remove the temporary fixture
 *   steps         print the 11 manual smoke-test steps
 *   bundle-check  unattended checks CI can run on the built macOS bundle
 *                 (executable, Info.plist identifier, capability contract)
 *
 * The fixture never contains real personal files, real API keys or real
 * service endpoints.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const FIXTURE_ROOT = path.join(os.tmpdir(), 'fox-native-smoke');

// 1x1 transparent PNG used for both the allowed and the out-of-scope image.
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64'
);

const SAMPLE_MD = [
  '# Fox native smoke',
  '',
  'Paragraph for selection, editing and reading-position checks.',
  '',
  '![allowed local image](images/ok.png)',
  '',
  '![escaping image](../outside/secret.png)',
  '',
  '- [ ] task item',
  '- [x] done item',
  '',
].join('\n');

const WORKSPACE_README = ['# Workspace root', '', 'Workspace index check.', ''].join('\n');
const WORKSPACE_NOTE = ['# Second note', '', 'Nested markdown file.', ''].join('\n');

export const SMOKE_STEPS = [
  '启动未签名或本地开发版 Fox（npm run tauri:dev 或已构建的 Fox.app）。',
  '通过文件选择器（Cmd/Ctrl+O）打开 <fixture>/root/sample.md。',
  '确认 Markdown 标题、段落、任务列表正常显示。',
  '确认 images/ok.png 正常显示（Rust 授权目录校验通过后加载）。',
  '确认 ../outside/secret.png 显示「已拦截本地图片」占位，且未发起请求。',
  '打开 <fixture>/workspace 文件夹，确认只索引 README.md 与 note.md，不索引 ignored.txt。',
  '进入编辑模式，追加一行并保存（Cmd/Ctrl+S），确认保存成功提示。',
  '重新打开 sample.md（最近文档或文件选择器），确认修改已持久化。',
  '在设置中保存一个测试 Key，确认设置页只显示掩码，且磁盘配置只存占位符。',
  '点击「更换密钥」清空并保存，退出并重新启动应用，确认 Key 为空（旧 Key 不会恢复）。',
  '退出应用并运行 node scripts/native-smoke.mjs cleanup 清理临时目录。',
];

function prepareFixture() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  const docDir = path.join(FIXTURE_ROOT, 'root');
  const imagesDir = path.join(docDir, 'images');
  const outsideDir = path.join(FIXTURE_ROOT, 'outside');
  const workspaceDir = path.join(FIXTURE_ROOT, 'workspace');
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });

  fs.writeFileSync(path.join(docDir, 'sample.md'), SAMPLE_MD, 'utf-8');
  fs.writeFileSync(path.join(imagesDir, 'ok.png'), ONE_PIXEL_PNG);
  fs.writeFileSync(path.join(outsideDir, 'secret.png'), ONE_PIXEL_PNG);
  fs.writeFileSync(path.join(workspaceDir, 'README.md'), WORKSPACE_README, 'utf-8');
  fs.writeFileSync(path.join(workspaceDir, 'note.md'), WORKSPACE_NOTE, 'utf-8');
  fs.writeFileSync(path.join(workspaceDir, 'ignored.txt'), 'not markdown\n', 'utf-8');

  return {
    docDir,
    sample: path.join(docDir, 'sample.md'),
    okImage: path.join(imagesDir, 'ok.png'),
    secretImage: path.join(outsideDir, 'secret.png'),
    workspaceDir,
  };
}

function cleanupFixture() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  return FIXTURE_ROOT;
}

function locateApp(explicitPath) {
  const candidates = [
    explicitPath,
    path.join(repoRoot, 'src-tauri', 'target', 'release', 'bundle', 'macos', 'Fox.app'),
    path.join(os.homedir(), '.cache', 'fox-target', 'release', 'bundle', 'macos', 'Fox.app'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return path.resolve(candidate);
  }
  return null;
}

function bundleCheck(explicitPath) {
  const appPath = locateApp(explicitPath);
  if (!appPath) {
    console.error(
      'bundle-check: Fox.app not found. Build it first (npm run tauri:build:unsigned) or pass the path.'
    );
    process.exit(1);
  }

  const binaryName = path.basename(appPath, '.app');
  const binaryPath = path.join(appPath, 'Contents', 'MacOS', binaryName);
  if (!fs.existsSync(binaryPath)) {
    console.error(`bundle-check: binary missing: ${binaryPath}`);
    process.exit(1);
  }
  fs.accessSync(binaryPath, fs.constants.X_OK);

  const plistPath = path.join(appPath, 'Contents', 'Info.plist');
  const plist = fs.readFileSync(plistPath, 'utf-8');
  if (!plist.includes('com.fox.reader')) {
    console.error('bundle-check: Info.plist is missing the com.fox.reader bundle identifier');
    process.exit(1);
  }

  const capability = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'src-tauri', 'capabilities', 'default.json'), 'utf-8')
  );
  const fsPerms = (capability.permissions || []).filter((p) => String(p).startsWith('fs:'));
  if (fsPerms.length > 0) {
    console.error(`bundle-check: broad fs permissions must not be granted: ${fsPerms.join(', ')}`);
    process.exit(1);
  }

  const rust = fs.readFileSync(path.join(repoRoot, 'src-tauri', 'src', 'lib.rs'), 'utf-8');
  for (const cmd of ['read_markdown_file', 'resolve_markdown_asset', 'read_workspace_markdown_file']) {
    if (!new RegExp(`${cmd}\\s*,`).test(rust)) {
      console.error(`bundle-check: Rust command ${cmd} is not registered in invoke_handler`);
      process.exit(1);
    }
  }

  console.log(`bundle-check OK: ${appPath}`);
  console.log(`  binary: ${binaryPath} (executable)`);
  console.log('  Info.plist: com.fox.reader present');
  console.log('  capability: no fs:* permissions');
  console.log('  Rust commands: read_markdown_file, resolve_markdown_asset registered');
  console.log('  note: interactive native smoke (docs/NATIVE_SMOKE_TEST.md) is still manual');
}

const command = process.argv[2] || 'help';

if (command === 'prepare') {
  const fixture = prepareFixture();
  console.log(`Fixture prepared at ${FIXTURE_ROOT}`);
  console.log(`  sample.md      ${fixture.sample}`);
  console.log(`  allowed image  ${fixture.okImage}`);
  console.log(`  blocked image  ${fixture.secretImage}`);
  console.log(`  workspace      ${fixture.workspaceDir}`);
  console.log('');
  console.log('Manual steps (docs/NATIVE_SMOKE_TEST.md):');
  SMOKE_STEPS.forEach((step, i) => console.log(`  ${i + 1}. ${step}`));
} else if (command === 'cleanup') {
  const removed = cleanupFixture();
  console.log(`Fixture removed: ${removed}`);
} else if (command === 'steps') {
  SMOKE_STEPS.forEach((step, i) => console.log(`${i + 1}. ${step}`));
} else if (command === 'bundle-check') {
  bundleCheck(process.argv[3]);
} else {
  console.log('Usage: node scripts/native-smoke.mjs <prepare|cleanup|steps|bundle-check [Fox.app]>');
  process.exit(command === 'help' || command === '--help' ? 0 : 1);
}
