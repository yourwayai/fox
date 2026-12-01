import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const APP_NAME = 'Fox';
const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8'));
const VERSION = pkg.version || '0.1.0';
const ARCH = process.arch === 'arm64' ? 'aarch64' : 'x64';
const ENTITLEMENTS_PATH = path.join(process.cwd(), 'src-tauri', 'Entitlements.plist');

function parseArgs(argv) {
  const args = {
    appPath: '',
    dmgPath: '',
    verifyOnly: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === '--app' && argv[i + 1]) {
      args.appPath = argv[++i];
    } else if (cur === '--dmg' && argv[i + 1]) {
      args.dmgPath = argv[++i];
    } else if (cur === '--verify-only') {
      args.verifyOnly = true;
    } else if (cur === '--dry-run') {
      args.dryRun = true;
    }
  }
  return args;
}

function findExisting(candidates) {
  return candidates.find((p) => p && fs.existsSync(p)) || '';
}

function resolveNotaryAuthArgs(env) {
  if (env.APPLE_NOTARY_PROFILE) {
    return ['--keychain-profile', env.APPLE_NOTARY_PROFILE];
  }
  if (env.APPLE_API_KEY_PATH && env.APPLE_API_KEY && env.APPLE_API_ISSUER) {
    return [
      '--key',
      env.APPLE_API_KEY_PATH,
      '--key-id',
      env.APPLE_API_KEY,
      '--issuer',
      env.APPLE_API_ISSUER,
    ];
  }
  if (env.APPLE_ID && env.APPLE_PASSWORD && env.APPLE_TEAM_ID) {
    return [
      '--apple-id',
      env.APPLE_ID,
      '--password',
      env.APPLE_PASSWORD,
      '--team-id',
      env.APPLE_TEAM_ID,
    ];
  }
  return null;
}

function runCmd(cmd, cmdArgs, dryRun) {
  const rendered = [cmd, ...cmdArgs].map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ');
  console.log(`$ ${rendered}`);
  if (dryRun) return;
  execFileSync(cmd, cmdArgs, { stdio: 'inherit' });
}

function main() {
  if (process.platform !== 'darwin') {
    console.error('❌ macOS notarization can only run on macOS (darwin).');
    process.exit(1);
  }

  const cli = parseArgs(process.argv.slice(2));
  const appPath =
    cli.appPath ||
    findExisting([
      path.join(os.homedir(), '.cache', 'fox-target', 'release', 'bundle', 'macos', `${APP_NAME}.app`),
      path.join(process.cwd(), 'src-tauri', 'target', 'release', 'bundle', 'macos', `${APP_NAME}.app`),
    ]);

  const dmgPath =
    cli.dmgPath ||
    findExisting([
      path.join(os.homedir(), '.cache', 'fox-target', 'release', 'bundle', 'dmg', `${APP_NAME}_${VERSION}_${ARCH}.dmg`),
      path.join(process.cwd(), 'src-tauri', 'target', 'release', 'bundle', 'dmg', `${APP_NAME}_${VERSION}_${ARCH}.dmg`),
    ]);

  if (!appPath && !dmgPath && !cli.dryRun) {
    console.error('❌ 未找到 Fox.app 或 Fox_*.dmg，请先运行 npm run tauri:build 或 npm run bundle:dmg。');
    process.exit(1);
  }

  console.log(`🦊 Fox macOS Signing & Notarization`);
  console.log(`   App Bundle : ${appPath || '(not found)'}`);
  console.log(`   DMG Image  : ${dmgPath || '(not found)'}`);

  if (cli.verifyOnly) {
    if (appPath) {
      runCmd('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], cli.dryRun);
      runCmd('spctl', ['-a', '-t', 'exec', '-vv', appPath], cli.dryRun);
    }
    if (dmgPath) {
      runCmd('codesign', ['--verify', '--strict', '--verbose=2', dmgPath], cli.dryRun);
      runCmd('xcrun', ['stapler', 'validate', dmgPath], cli.dryRun);
      runCmd('spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-v', dmgPath], cli.dryRun);
    }
    console.log('\n✅ Gatekeeper & Notarization verification completed.');
    return;
  }

  const signingIdentity = process.env.APPLE_SIGNING_IDENTITY || '';
  const authArgs = resolveNotaryAuthArgs(process.env);

  if (!authArgs && !cli.dryRun) {
    console.error(
      '❌ 缺少 Apple 公证凭据环境变量。请配置以下任一组合：\n' +
        '   1) APPLE_NOTARY_PROFILE=<keychain-profile>\n' +
        '   2) APPLE_API_KEY_PATH + APPLE_API_KEY + APPLE_API_ISSUER\n' +
        '   3) APPLE_ID + APPLE_PASSWORD + APPLE_TEAM_ID'
    );
    process.exit(1);
  }

  const effectiveAuthArgs = authArgs || ['--keychain-profile', 'FoxNotary'];

  if (signingIdentity && appPath) {
    const signArgs = ['--force', '--deep', '--options', 'runtime', '--timestamp'];
    if (fs.existsSync(ENTITLEMENTS_PATH)) {
      signArgs.push('--entitlements', ENTITLEMENTS_PATH);
    }
    signArgs.push('--sign', signingIdentity, appPath);
    runCmd('codesign', signArgs, cli.dryRun);
    runCmd('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], cli.dryRun);
  }

  const targetToNotarize = dmgPath || appPath || `${APP_NAME}_${VERSION}_${ARCH}.dmg`;

  if (signingIdentity && dmgPath) {
    runCmd('codesign', ['--force', '--sign', signingIdentity, '--timestamp', dmgPath], cli.dryRun);
  }

  console.log('\n📤 Submitting to Apple Notarization service (xcrun notarytool)...');
  runCmd('xcrun', ['notarytool', 'submit', targetToNotarize, ...effectiveAuthArgs, '--wait'], cli.dryRun);

  console.log('\n📎 Stapling notarization ticket...');
  runCmd('xcrun', ['stapler', 'staple', targetToNotarize], cli.dryRun);
  runCmd('xcrun', ['stapler', 'validate', targetToNotarize], cli.dryRun);

  if (dmgPath) {
    runCmd('spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-v', dmgPath], cli.dryRun);
  } else if (appPath) {
    runCmd('spctl', ['-a', '-t', 'exec', '-vv', appPath], cli.dryRun);
  }

  console.log('\n🎉 Apple Developer Signing & Notarization succeeded!');
}

main();
