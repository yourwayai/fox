import { isTauri, convertFileSrc } from '@tauri-apps/api/core';
import type { WorkspaceNode, WorkspaceState } from '../types';

export function isTauriApp(): boolean {
  try {
    return isTauri();
  } catch {
    return false;
  }
}

export const FOX_KEYCHAIN_SERVICE = 'ai.yourway.fox';
export const KEYCHAIN_PLACEHOLDER = '[KEYCHAIN_SECURED]';

/**
 * FNV-1a 64-bit content fingerprint rendered as 16 lowercase hex chars.
 * Must stay byte-for-byte identical to `content_fingerprint` in
 * `src-tauri/src/lib.rs` so the frontend and the native conflict check agree
 * on what "unchanged" means. Operates on UTF-8 bytes, not UTF-16 code units.
 */
export function fnv1a64Hex(content: string): string {
  const bytes = new TextEncoder().encode(content);
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = (1n << 64n) - 1n;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

/**
 * Check if OS Keychain / Credential Manager is available in current environment
 */
export async function isKeychainSupported(): Promise<boolean> {
  if (!isTauriApp()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<boolean>('is_keychain_available');
  } catch (err) {
    console.warn('[tauriBridge] isKeychainSupported check failed:', err);
    return false;
  }
}

/**
 * Save secret credential into OS Keychain / Credential Manager
 */
export async function saveSecureCredential(key: string, value: string): Promise<boolean> {
  if (!isTauriApp() || !key) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('save_credential', {
      service: FOX_KEYCHAIN_SERVICE,
      key,
      value,
    });
    return true;
  } catch (err) {
    console.error(`[tauriBridge] Failed to save credential for key "${key}":`, err);
    return false;
  }
}

/**
 * Get secret credential from OS Keychain / Credential Manager
 */
export async function getSecureCredential(key: string): Promise<string | null> {
  if (!isTauriApp() || !key) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const cred = await invoke<string | null>('get_credential', {
      service: FOX_KEYCHAIN_SERVICE,
      key,
    });
    return cred;
  } catch (err) {
    console.error(`[tauriBridge] Failed to get credential for key "${key}":`, err);
    return null;
  }
}

/**
 * Delete secret credential from OS Keychain / Credential Manager
 */
export async function deleteSecureCredential(key: string): Promise<boolean> {
  if (!isTauriApp() || !key) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('delete_credential', {
      service: FOX_KEYCHAIN_SERVICE,
      key,
    });
    return true;
  } catch (err) {
    console.error(`[tauriBridge] Failed to delete credential for key "${key}":`, err);
    return false;
  }
}


export interface NativeTextFile {
  path: string;
  name: string;
  content: string;
  /** Native FNV-1a content fingerprint returned by Rust (when available). */
  contentHash?: string;
  /** On-disk mtime in ms since epoch returned by Rust (when available). */
  modifiedMs?: number;
}

/**
 * Open native system file picker to select a Markdown file
 */
export async function openMarkdownFileNative(): Promise<NativeTextFile | null> {
  if (!isTauriApp()) return null;

  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readTextFile, stat } = await import('@tauri-apps/plugin-fs');

    const selected = await open({
      multiple: false,
      directory: false,
      filters: [
        {
          name: 'Markdown',
          extensions: ['md', 'markdown', 'mdown', 'mkdn', 'txt'],
        },
      ],
    });

    if (!selected || typeof selected !== 'string') {
      return null;
    }

    const content = await readTextFile(selected);
    const fileName = selected.split(/[/\\]/).pop() || 'Untitled.md';
    let modifiedMs: number | undefined;
    try {
      const info = await stat(selected);
      const mtime = (info as { mtime?: Date | string | null }).mtime;
      if (mtime instanceof Date) modifiedMs = mtime.getTime();
      else if (typeof mtime === 'string') modifiedMs = Date.parse(mtime) || undefined;
    } catch {
      // mtime is best-effort; hash comparison still protects the file
    }

    return {
      path: selected,
      name: fileName,
      content,
      contentHash: fnv1a64Hex(content),
      modifiedMs,
    };
  } catch (err) {
    console.error('[tauriBridge] Failed to open native markdown file:', err);
    return null;
  }
}

/**
 * Read markdown file from an absolute disk path directly (e.g. drag & drop or recent list)
 */
export async function readMarkdownFileFromPath(filePath: string): Promise<NativeTextFile | null> {
  if (!isTauriApp()) return null;

  try {
    const { readTextFile, stat } = await import('@tauri-apps/plugin-fs');
    const content = await readTextFile(filePath);
    const fileName = filePath.split(/[/\\]/).pop() || 'Untitled.md';
    let modifiedMs: number | undefined;
    try {
      const info = await stat(filePath);
      const mtime = (info as { mtime?: Date | string | null }).mtime;
      if (mtime instanceof Date) modifiedMs = mtime.getTime();
      else if (typeof mtime === 'string') modifiedMs = Date.parse(mtime) || undefined;
    } catch {
      // mtime is best-effort; hash comparison still protects the file
    }

    return {
      path: filePath,
      name: fileName,
      content,
      contentHash: fnv1a64Hex(content),
      modifiedMs,
    };
  } catch (err) {
    console.error(`[tauriBridge] Failed to read file from path "${filePath}":`, err);
    return null;
  }
}

interface RustWorkspaceScanResult {
  rootPath: string;
  rootName: string;
  nodes: WorkspaceNode[];
  totalFiles: number;
  truncated: boolean;
}

interface RustWorkspaceFilePayload {
  path: string;
  name: string;
  content: string;
  contentHash?: string;
  modifiedMs?: number;
}

export interface WriteConflictDetails {
  kind: 'externalModification' | string;
  message: string;
  actualHash: string;
  expectedHash: string;
  actualModifiedMs: number;
  expectedModifiedMs: number;
  currentContent: string;
}

export interface WriteMarkdownResult {
  ok: boolean;
  payload: RustWorkspaceFilePayload | null;
  conflict: WriteConflictDetails | null;
}

/**
 * Open native OS directory picker to select a Markdown workspace folder.
 */
export async function openWorkspaceFolderNative(): Promise<string | null> {
  if (!isTauriApp()) return null;
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({
      multiple: false,
      directory: true,
    });
    if (!selected || typeof selected !== 'string') {
      return null;
    }
    return selected;
  } catch (err) {
    console.error('[tauriBridge] Failed to open native workspace folder:', err);
    return null;
  }
}

/**
 * Scan a workspace directory for Markdown files via the native Rust scanner.
 */
export async function scanWorkspaceMarkdownNative(rootPath: string): Promise<WorkspaceState | null> {
  if (!isTauriApp() || !rootPath) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<RustWorkspaceScanResult>('scan_workspace_markdown', { rootPath });
    return {
      rootPath: res.rootPath,
      rootName: res.rootName,
      nodes: res.nodes,
      totalFiles: res.totalFiles,
      truncated: res.truncated,
      lastScannedAt: Date.now(),
      isWebSession: false,
    };
  } catch (err) {
    console.error(`[tauriBridge] Failed to scan workspace "${rootPath}":`, err);
    return null;
  }
}

/**
 * Read a Markdown file within an authorized workspace root via native Rust path-checked reader.
 */
export async function readWorkspaceFileNative(
  rootPath: string,
  filePath: string
): Promise<NativeTextFile | null> {
  if (!isTauriApp() || !rootPath || !filePath) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<NativeTextFile>('read_workspace_markdown_file', {
      rootPath,
      filePath,
    });
  } catch (err) {
    console.error(`[tauriBridge] Failed to read workspace file "${filePath}":`, err);
    return null;
  }
}

/**
 * Write updated Markdown content back to an existing local file on disk (Tauri desktop mode).
 *
 * When `expectedHash` / `expectedModifiedMs` are supplied, the native command
 * re-reads the file first and refuses to overwrite if another program changed
 * it — returning a `WriteConflictDetails` payload so the UI can offer
 * overwrite / reload / merge. Write itself is atomic (temp file + rename).
 */
export async function writeMarkdownFileNative(
  filePath: string,
  content: string,
  options?: { expectedHash?: string; expectedModifiedMs?: number; forceWrite?: boolean }
): Promise<WriteMarkdownResult | null> {
  if (!isTauriApp() || !filePath) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<WriteMarkdownResult>('write_markdown_file', {
      filePath,
      content,
      expectedHash: options?.expectedHash ?? null,
      expectedModifiedMs: options?.expectedModifiedMs ?? null,
      forceWrite: options?.forceWrite ?? null,
    });
  } catch (err) {
    console.error(`[tauriBridge] Failed to write markdown file "${filePath}":`, err);
    return null;
  }
}

// In-memory File cache for browser `<input webkitdirectory>` sessions
const webWorkspaceFileMap = new Map<string, File>();

export function registerWebWorkspaceFiles(entries: Array<{ relativePath: string; file: File }>): void {
  webWorkspaceFileMap.clear();
  for (const entry of entries) {
    webWorkspaceFileMap.set(entry.relativePath, entry.file);
  }
}

export async function readWebWorkspaceFile(
  relativePath: string
): Promise<{ path: string; name: string; content: string } | null> {
  const file = webWorkspaceFileMap.get(relativePath);
  if (!file) return null;
  const content = await file.text();
  return {
    path: relativePath,
    name: file.name,
    content,
  };
}

export function clearWebWorkspaceFiles(): void {
  webWorkspaceFileMap.clear();
}

/**
 * Open external URL safely in default system browser
 */
export async function openExternal(url: string): Promise<void> {
  if (isTauriApp()) {
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url);
      return;
    } catch (err) {
      console.warn('[tauriBridge] plugin-opener failed, falling back to window.open:', err);
    }
  }

  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Resolve relative markdown image links to Tauri asset protocol URL or pass through web URLs.
 * Resolves paths like './images/pic.png' or '../assets/pic.png' against the doc's disk folder.
 */
export function resolveMarkdownImageSrc(src: string, docPath?: string): string {
  if (!src) return '';

  // Remote, data, or blob URLs are left intact
  if (/^(https?:\/\/|data:|blob:)/i.test(src)) {
    return src;
  }

  if (isTauriApp() && docPath) {
    try {
      // Find the folder of the document
      const lastSlash = Math.max(docPath.lastIndexOf('/'), docPath.lastIndexOf('\\'));
      const docDir = lastSlash >= 0 ? docPath.substring(0, lastSlash) : '';

      if (docDir) {
        // Resolve relative path segments
        const fullPath = normalizePath(`${docDir}/${src}`);
        return convertFileSrc(fullPath);
      }
    } catch (err) {
      console.warn('[tauriBridge] Failed to convert local file image:', err);
    }
  }

  return src;
}

function normalizePath(rawPath: string): string {
  const isWindows = rawPath.includes(':\\');
  const separator = isWindows ? '\\' : '/';
  const parts = rawPath.replace(/\\/g, '/').split('/');
  const stack: string[] = [];

  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else {
        stack.push('..');
      }
    } else {
      stack.push(part);
    }
  }

  const prefix = rawPath.startsWith('/') ? '/' : '';
  return prefix + stack.join(separator);
}

/**
 * Native HTTP fetch bypassing browser CORS limitations in Tauri desktop mode.
 */
export async function nativeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (isTauriApp()) {
    try {
      const { fetch: tauriHttpFetch } = await import('@tauri-apps/plugin-http');
      return await tauriHttpFetch(input, init);
    } catch (err) {
      console.warn('[tauriBridge] tauri plugin-http fetch failed, falling back to window.fetch:', err);
    }
  }

  return window.fetch(input, init);
}
