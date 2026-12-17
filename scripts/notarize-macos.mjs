import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const APP_NAME = 'Fox';
const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8'));
const VERSION = pkg.version || '0.1.0';
const ARCH = process.arch === 'arm64' ? 'aarch64' : 'x64';
const ENTITLEMENTS_PATH = path.join(process.cwd(), 'src-tauri', 'Entitlements.plist');
const REDACTED = '[REDACTED]';
const SENSITIVE_ENV_KEYS = [
  'APPLE_NOTARY_PROFILE',
  'APPLE_API_KEY_PATH',
  'APPLE_API_KEY',
  'APPLE_API_ISSUER',
  'APPLE_API_KEY_P8',
  'APPLE_ID',
  'APPLE_PASSWORD',
  'APPLE_TEAM_ID',
  'APPLE_CERTIFICATE',
  'APPLE_CERTIFICATE_PASSWORD',
];
const SENSITIVE_ARG_FLAGS = new Set([
  '--password',
  '--key',
  '--key-id',
  '--issuer',
  '--apple-id',
  '--team-id',
  '--keychain-profile',
  '--api-key',
  '--api-key-path',
  '--api-issuer',
]);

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

export function resolveNotaryAuthMode(env) {
  if (env.APPLE_NOTARY_PROFILE) {
    return 'keychain-profile';
  }
  if (env.APPLE_API_KEY_PATH && env.APPLE_API_KEY && env.APPLE_API_ISSUER) {
    return 'app-store-connect-api-key';
  }
  if (env.APPLE_ID && env.APPLE_PASSWORD && env.APPLE_TEAM_ID) {
    if (/^@(env|keychain):/i.test(env.APPLE_PASSWORD)) {
      throw new Error('Tauri @env:/@keychain: password references are not supported here; configure APPLE_NOTARY_PROFILE instead.');
    }
    return 'apple-id-password';
  }
  return null;
}

export function resolveNotaryAuthArgs(env) {
  const mode = resolveNotaryAuthMode(env);
  if (mode === 'keychain-profile') {
    return ['--keychain-profile', env.APPLE_NOTARY_PROFILE];
  }
  if (mode === 'app-store-connect-api-key') {
    return [
      '--key',
      env.APPLE_API_KEY_PATH,
      '--key-id',
      env.APPLE_API_KEY,
      '--issuer',
      env.APPLE_API_ISSUER,
    ];
  }
  if (mode === 'apple-id-password') {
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

function collectSensitiveArgValues(args) {
  const values = [];
  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);
    const equalsIndex = arg.indexOf('=');
    if (equalsIndex > 0 && SENSITIVE_ARG_FLAGS.has(arg.slice(0, equalsIndex))) {
      values.push(arg.slice(equalsIndex + 1));
    } else if (
      SENSITIVE_ARG_FLAGS.has(arg) &&
      args[i + 1] != null
    ) {
      values.push(String(args[i + 1]));
      i++;
    }
  }
  return values;
}

export function redactSensitiveText(text, env = process.env, args = []) {
  let safeText = String(text ?? '');
  const values = [
    ...SENSITIVE_ENV_KEYS.map((key) => env[key]),
    ...collectSensitiveArgValues(args),
  ]
    .filter((value) => value != null && String(value).length > 0)
    .map(String)
    .sort((a, b) => b.length - a.length);

  for (const value of values) {
    safeText = safeText.split(value).join(REDACTED);
  }
  return safeText;
}

export function redactCommandArgs(args, env = process.env) {
  const safeArgs = [];
  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);
    const equalsIndex = arg.indexOf('=');
    if (equalsIndex > 0 && SENSITIVE_ARG_FLAGS.has(arg.slice(0, equalsIndex))) {
      safeArgs.push(`${arg.slice(0, equalsIndex)}=${REDACTED}`);
    } else if (SENSITIVE_ARG_FLAGS.has(arg)) {
      safeArgs.push(arg, REDACTED);
      if (args[i + 1] != null) i++;
    } else {
      safeArgs.push(redactSensitiveText(arg, env, args));
    }
  }
  return safeArgs;
}

export function renderCommandLog(cmd, cmdArgs, env = process.env) {
  const rendered = [cmd, ...redactCommandArgs(cmdArgs, env)]
    .map((arg) => (arg.includes(' ') ? `"${arg}"` : arg))
    .join(' ');
  return `$ ${redactSensitiveText(rendered, env, cmdArgs)}`;
}

export function runCmd(cmd, cmdArgs, dryRun, env = process.env) {
  console.log(renderCommandLog(cmd, cmdArgs, env));
  if (dryRun) return;

  let result;
  try {
    result = spawnSync(cmd, cmdArgs, {
      encoding: 'utf8',
      env,
      maxBuffer: 20 * 1024 * 1024,
    });
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : 'unknown error';
    throw new Error(`${cmd} could not be started (${code}).`);
  }
  if (result.stdout) {
    process.stdout.write(redactSensitiveText(result.stdout, env, cmdArgs));
  }
  if (result.stderr) {
    process.stderr.write(redactSensitiveText(result.stderr, env, cmdArgs));
  }
  if (result.error) {
    throw new Error(`${cmd} could not be started (${result.error.code || 'unknown error'}).`);
  }
  if (result.status !== 0) {
    const signal = result.signal ? ` (signal ${result.signal})` : '';
    throw new Error(`${cmd} exited with status ${result.status ?? 'unknown'}${signal}.`);
  }
}

export function main() {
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Notarization command failed.';
    console.error(`❌ ${redactSensitiveText(message, process.env)}`);
    process.exitCode = 1;
  }
}
