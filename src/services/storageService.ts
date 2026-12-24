import {
  ProviderConfig,
  ChatMessage,
  RecentDocumentMeta,
  ThemeMode,
  Language,
  PromptAction,
} from '../types';
import { DEFAULT_PROMPT_ACTIONS } from '../utils/contextExtractor';
import { IStorageAdapter } from './storage/types';
import { LocalStorageAdapter } from './storage/localStorageAdapter';
import { IndexedDBAdapter } from './storage/indexedDBAdapter';
import {
  isTauriApp,
  isKeychainSupported,
  saveSecureCredential,
  getSecureCredential,
  deleteSecureCredential,
  KEYCHAIN_PLACEHOLDER,
} from '../utils/tauriBridge';

const localFallback = new LocalStorageAdapter();
const idbAdapter = new IndexedDBAdapter();

let currentAdapter: IStorageAdapter = idbAdapter;

// Synchronous memory cache populated immediately from localStorage
class MemoryCache {
  theme: ThemeMode = 'system';
  language: Language = 'zh';
  tocOpen: boolean = false;
  reduceMotion: boolean = false;
  activeConfigId: string | null = null;
  providerConfigs: ProviderConfig[] = [];
  recentDocs: RecentDocumentMeta[] = [];
  confirmedDomains: string[] = [];
  trustedImageDomains: string[] = [];
  promptActions: PromptAction[] = [...DEFAULT_PROMPT_ACTIONS];
  workspaceRootPath: string | null = null;
  workspaceOpen: boolean = false;
  docContents: Map<string, string> = new Map();
  docHashes: Map<string, string> = new Map();
  chatMessages: Map<string, ChatMessage[]> = new Map();
  readingPositions: Map<string, { progress: number; scrollTop: number }> = new Map();

  constructor() {
    this.hydrateFromLocalStorage();
  }

  hydrateFromLocalStorage() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const t = localStorage.getItem('fox_theme');
      if (t === 'light' || t === 'dark' || t === 'system') this.theme = t;

      const lang = localStorage.getItem('fox_language');
      if (lang === 'zh' || lang === 'en') this.language = lang;

      this.tocOpen = localStorage.getItem('fox_toc_open') === 'true';

      const rm = localStorage.getItem('fox_reduce_motion');
      if (rm !== null) {
        this.reduceMotion = rm === 'true';
      } else {
        this.reduceMotion = Boolean(
          window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        );
      }

      this.activeConfigId = localStorage.getItem('fox_active_config_id');

      const configs = localStorage.getItem('fox_provider_configs');
      if (configs) this.providerConfigs = JSON.parse(configs);

      const docs = localStorage.getItem('fox_recent_docs');
      if (docs) this.recentDocs = JSON.parse(docs);

      const domains = localStorage.getItem('fox_confirmed_domains');
      if (domains) this.confirmedDomains = JSON.parse(domains);

      const imageDomains = localStorage.getItem('fox_trusted_image_domains');
      if (imageDomains) this.trustedImageDomains = JSON.parse(imageDomains);

      const savedActions = localStorage.getItem('fox_prompt_actions');
      if (savedActions) {
        this.promptActions = JSON.parse(savedActions);
      } else {
        this.promptActions = [...DEFAULT_PROMPT_ACTIONS];
      }

      this.workspaceRootPath = localStorage.getItem('fox_workspace_root_path');
      this.workspaceOpen = localStorage.getItem('fox_workspace_open') === 'true';
    } catch (e) {
      console.warn('[StorageService] Error during initial sync hydration:', e);
    }
  }
}

const memory = new MemoryCache();

export interface CredentialSyncError {
  configId: string;
  action: 'save' | 'delete';
  message: string;
}

export interface CredentialSyncResult {
  ok: boolean;
  errors: CredentialSyncError[];
}

export interface CredentialSyncDeps {
  isDesktop: boolean;
  save: (key: string, value: string) => Promise<boolean>;
  remove: (key: string) => Promise<boolean>;
}

/**
 * Synchronize OS Keychain credentials between two provider-config snapshots.
 *
 * State table (REPAIR_PLAYBOOK stage 3):
 * | previous        | next                       | action                          |
 * |-----------------|----------------------------|---------------------------------|
 * | any             | config removed             | delete credential               |
 * | no key          | no key                     | no-op                           |
 * | has key         | '' (cleared by user)       | delete credential               |
 * | has key         | new plaintext key          | save (overwrite)                |
 * | has key         | KEYCHAIN_PLACEHOLDER       | keep existing credential        |
 * | no key          | new plaintext key          | save                            |
 * | any             | web mode                   | no native calls at all          |
 *
 * Only metadata and opaque key strings pass through; nothing is logged.
 */
export async function syncProviderCredentials(
  previousConfigs: ProviderConfig[],
  nextConfigs: ProviderConfig[],
  deps?: Partial<CredentialSyncDeps>
): Promise<CredentialSyncResult> {
  const isDesktop = deps?.isDesktop ?? isTauriApp();
  const save = deps?.save ?? saveSecureCredential;
  const remove = deps?.remove ?? deleteSecureCredential;
  const errors: CredentialSyncError[] = [];

  if (!isDesktop) {
    return { ok: true, errors };
  }

  const prevById = new Map(previousConfigs.map((c) => [c.id, c]));
  const nextIds = new Set(nextConfigs.map((c) => c.id));

  // Removed configs: drop any credential they may still hold.
  for (const prev of previousConfigs) {
    if (nextIds.has(prev.id)) continue;
    const ok = await remove(`api_key_${prev.id}`).catch(() => false);
    if (!ok) {
      errors.push({ configId: prev.id, action: 'delete', message: '删除钥匙串凭据失败' });
    }
  }

  for (const cfg of nextConfigs) {
    const prev = prevById.get(cfg.id);
    const nextKey = cfg.apiKey || '';
    const keyId = `api_key_${cfg.id}`;

    // Placeholder means "keep whatever the Keychain already holds".
    if (nextKey === KEYCHAIN_PLACEHOLDER) continue;

    if (nextKey === '') {
      // Only delete when the previous snapshot actually had a key, so a fresh
      // empty config does not trigger a pointless native call.
      if (prev && (prev.apiKey || '') !== '') {
        const ok = await remove(keyId).catch(() => false);
        if (!ok) {
          errors.push({ configId: cfg.id, action: 'delete', message: '删除钥匙串凭据失败' });
        }
      }
      continue;
    }

    const ok = await save(keyId, nextKey).catch(() => false);
    if (!ok) {
      errors.push({ configId: cfg.id, action: 'save', message: '写入钥匙串失败' });
    }
  }

  return { ok: errors.length === 0, errors };
}

let isInitialized = false;
let initPromise: Promise<void> | null = null;

async function initAsyncStorage(): Promise<void> {
  try {
    await idbAdapter.init();
    currentAdapter = idbAdapter;

    // Background sync: If IndexedDB is empty but localStorage has data, migrate it!
    const idbConfigs = await idbAdapter.getProviderConfigs();
    if (idbConfigs.length === 0 && memory.providerConfigs.length > 0) {
      await idbAdapter.saveProviderConfigs(memory.providerConfigs);
    }
    const idbDocs = await idbAdapter.getRecentDocs();
    if (idbDocs.length === 0 && memory.recentDocs.length > 0) {
      for (const doc of memory.recentDocs) {
        const content = localStorage.getItem(`fox_doc_content_${doc.id}`) || undefined;
        await idbAdapter.saveRecentDoc(doc, content);
      }
    }
    // Hydrate OS Keychain credentials in desktop mode
    await StorageService.hydrateSecureCredentials().catch((e) => {
      console.warn('[StorageService] Failed to hydrate secure credentials:', e);
    });
    // One-shot cleanup for document records orphaned by older builds that only
    // removed the recent-list entry. Idempotent and best effort.
    await idbAdapter.pruneOrphanedDocumentData().catch(() => {});
    isInitialized = true;
  } catch (err) {
    console.warn('[StorageService] Falling back to LocalStorageAdapter:', err);
    currentAdapter = localFallback;
  }
}

export class StorageService {
  public static isReady(): boolean {
    return isInitialized;
  }

  public static async waitForInit(): Promise<void> {
    await initPromise;
  }

  public static getTheme(): ThemeMode {
    return memory.theme;
  }

  public static saveTheme(theme: ThemeMode): void {
    memory.theme = theme;
    localFallback.saveTheme(theme);
    currentAdapter.saveTheme(theme).catch(() => {});
  }

  public static getLanguage(): Language {
    return memory.language;
  }

  public static saveLanguage(language: Language): void {
    memory.language = language;
    try {
      localStorage.setItem('fox_language', language);
    } catch {}
  }

  public static getTocOpen(): boolean {
    return memory.tocOpen;
  }

  public static saveTocOpen(open: boolean): void {
    memory.tocOpen = open;
    localFallback.saveTocOpen(open);
    currentAdapter.saveTocOpen(open).catch(() => {});
  }

  public static getWorkspaceRootPath(): string | null {
    return memory.workspaceRootPath;
  }

  public static saveWorkspaceRootPath(rootPath: string | null): void {
    memory.workspaceRootPath = rootPath;
    try {
      if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
      if (rootPath) {
        localStorage.setItem('fox_workspace_root_path', rootPath);
      } else {
        localStorage.removeItem('fox_workspace_root_path');
      }
    } catch {}
  }

  public static getWorkspaceOpen(): boolean {
    return memory.workspaceOpen;
  }

  public static saveWorkspaceOpen(open: boolean): void {
    memory.workspaceOpen = open;
    try {
      if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
      localStorage.setItem('fox_workspace_open', open ? 'true' : 'false');
    } catch {}
  }

  public static getReduceMotion(): boolean {
    return memory.reduceMotion;
  }

  public static saveReduceMotion(reduce: boolean): void {
    memory.reduceMotion = reduce;
    localFallback.saveReduceMotion(reduce);
    currentAdapter.saveReduceMotion(reduce).catch(() => {});
  }

  /**
   * Check if OS Keychain / Credential Manager is available in current environment
   */
  public static async isKeychainAvailable(): Promise<boolean> {
    return await isKeychainSupported();
  }

  /**
   * Asynchronously hydrate real API keys from OS Keychain in desktop mode.
   * Also migrates any legacy unencrypted keys from local storage to Keychain.
   */
  public static async hydrateSecureCredentials(): Promise<boolean> {
    if (!isTauriApp()) return false;
    const isSupported = await isKeychainSupported();
    if (!isSupported) return false;

    let hasUpdates = false;
    let diskNeedsSanitize = false;
    const securedLegacyIds = new Set<string>();

    for (const config of memory.providerConfigs) {
      const keyId = `api_key_${config.id}`;
      const stored = config.apiKey || '';

      if (stored === KEYCHAIN_PLACEHOLDER) {
        // Only the placeholder explicitly says "the secret lives in Keychain".
        const secret = await getSecureCredential(keyId);
        if (secret) {
          config.apiKey = secret;
          hasUpdates = true;
        }
      } else if (stored !== '') {
        // Legacy plaintext key → migrate to Keychain. Keep the plaintext copy
        // unless the secure write actually succeeded.
        const saved = await saveSecureCredential(keyId, stored);
        if (saved) {
          securedLegacyIds.add(config.id);
          diskNeedsSanitize = true;
          hasUpdates = true;
        }
      } else {
        // Empty key means the user cleared it: NEVER read it back from the
        // Keychain. Purge residue left by older builds that failed to delete.
        await deleteSecureCredential(keyId).catch(() => {});
      }
    }

    if (diskNeedsSanitize) {
      // Replace migrated plaintext keys with placeholders; leave empty configs
      // empty and any failed legacy migration untouched so no key is lost.
      const sanitized = memory.providerConfigs.map((c) => {
        if (c.apiKey === KEYCHAIN_PLACEHOLDER || securedLegacyIds.has(c.id)) {
          return { ...c, apiKey: KEYCHAIN_PLACEHOLDER };
        }
        return { ...c };
      });
      localFallback.saveProviderConfigs(sanitized);
      currentAdapter.saveProviderConfigs(sanitized).catch(() => {});
    }

    return hasUpdates;
  }

  /**
   * Sync Keychain entries for a provider-config change before persisting the
   * sanitized config list. Returns a structured result; callers must not treat
   * a failed sync as success.
   */
  public static async syncProviderCredentials(
    previousConfigs: ProviderConfig[],
    nextConfigs: ProviderConfig[]
  ): Promise<CredentialSyncResult> {
    return syncProviderCredentials(previousConfigs, nextConfigs);
  }

  /**
   * Remove credential from OS Keychain when a config is deleted
   */
  public static async deleteSecureCredentialForConfig(configId: string): Promise<void> {
    if (isTauriApp()) {
      await deleteSecureCredential(`api_key_${configId}`);
    }
  }

  public static getProviderConfigs(): ProviderConfig[] {
    return memory.providerConfigs;
  }

  public static saveProviderConfigs(configs: ProviderConfig[]): void {
    memory.providerConfigs = configs;
    if (isTauriApp()) {
      // Credential sync is performed by syncProviderCredentials() before this
      // method is called. Disk storage only ever receives placeholders so raw
      // secrets are never written unencrypted.
      const sanitized = configs.map((c) => ({
        ...c,
        apiKey: c.apiKey ? KEYCHAIN_PLACEHOLDER : '',
      }));
      localFallback.saveProviderConfigs(sanitized);
      currentAdapter.saveProviderConfigs(sanitized).catch(() => {});
    } else {
      localFallback.saveProviderConfigs(configs);
      currentAdapter.saveProviderConfigs(configs).catch(() => {});
    }
  }

  public static getActiveConfigId(): string | null {
    return memory.activeConfigId;
  }

  public static setActiveConfigId(id: string): void {
    memory.activeConfigId = id;
    localFallback.saveActiveConfigId(id);
    currentAdapter.saveActiveConfigId(id).catch(() => {});
  }

  public static getConfirmedDomains(): string[] {
    return memory.confirmedDomains;
  }

  public static saveConfirmedDomain(domain: string): void {
    if (!memory.confirmedDomains.includes(domain)) {
      memory.confirmedDomains.push(domain);
      try {
        localStorage.setItem('fox_confirmed_domains', JSON.stringify(memory.confirmedDomains));
      } catch {}
    }
  }

  public static getTrustedImageDomains(): string[] {
    return memory.trustedImageDomains;
  }

  public static saveTrustedImageDomain(domain: string): void {
    const clean = domain.toLowerCase().trim();
    if (clean && !memory.trustedImageDomains.includes(clean)) {
      memory.trustedImageDomains.push(clean);
      try {
        localStorage.setItem('fox_trusted_image_domains', JSON.stringify(memory.trustedImageDomains));
      } catch {}
    }
  }

  public static removeTrustedImageDomain(domain: string): void {
    const clean = domain.toLowerCase().trim();
    memory.trustedImageDomains = memory.trustedImageDomains.filter((d) => d !== clean);
    try {
      localStorage.setItem('fox_trusted_image_domains', JSON.stringify(memory.trustedImageDomains));
    } catch {}
  }

  public static clearTrustedImageDomains(): void {
    memory.trustedImageDomains = [];
    try {
      localStorage.removeItem('fox_trusted_image_domains');
    } catch {}
  }

  public static getPromptActions(): PromptAction[] {
    return memory.promptActions;
  }

  public static savePromptActions(actions: PromptAction[]): void {
    memory.promptActions = actions;
    try {
      localStorage.setItem('fox_prompt_actions', JSON.stringify(actions));
    } catch {}
  }

  public static resetPromptActions(): PromptAction[] {
    memory.promptActions = [...DEFAULT_PROMPT_ACTIONS];
    try {
      localStorage.removeItem('fox_prompt_actions');
    } catch {}
    return memory.promptActions;
  }

  public static getMessages(documentId: string): ChatMessage[] {
    const cached = memory.chatMessages.get(documentId);
    if (cached) return cached;
    try {
      const data = localStorage.getItem(`fox_chat_messages_${documentId}`);
      if (data) {
        const parsed = JSON.parse(data);
        memory.chatMessages.set(documentId, parsed);
        return parsed;
      }
    } catch {}
    return [];
  }

  public static saveMessages(documentId: string, messages: ChatMessage[]): void {
    memory.chatMessages.set(documentId, messages);
    localFallback.saveMessages(documentId, messages);
    currentAdapter.saveMessages(documentId, messages).catch(() => {});
  }

  public static getReadingProgress(documentId: string): number {
    const pos = memory.readingPositions.get(documentId);
    if (pos) return pos.progress;
    try {
      const val = localStorage.getItem(`fox_reading_progress_${documentId}`);
      return val ? parseFloat(val) : 0;
    } catch {
      return 0;
    }
  }

  public static getReadingScrollTop(documentId: string): number {
    const pos = memory.readingPositions.get(documentId);
    if (pos) return pos.scrollTop;
    try {
      const val = localStorage.getItem(`fox_reading_scroll_top_${documentId}`);
      return val ? parseFloat(val) : 0;
    } catch {
      return 0;
    }
  }

  public static saveReadingPosition(documentId: string, progress: number, scrollTop: number): void {
    memory.readingPositions.set(documentId, { progress, scrollTop });
    localFallback.saveReadingPosition(documentId, progress, scrollTop);
    currentAdapter.saveReadingPosition(documentId, progress, scrollTop).catch(() => {});
  }

  public static getDocHash(documentId: string): string | null {
    if (memory.docHashes.has(documentId)) {
      return memory.docHashes.get(documentId)!;
    }
    try {
      const hash = localStorage.getItem(`fox_doc_hash_${documentId}`);
      if (hash) {
        memory.docHashes.set(documentId, hash);
        return hash;
      }
    } catch {}
    return null;
  }

  public static saveDocHash(documentId: string, hash: string): void {
    memory.docHashes.set(documentId, hash);
    localFallback.saveDocHash(documentId, hash);
    currentAdapter.saveDocHash(documentId, hash).catch(() => {});
  }

  public static getRecentDocs(): RecentDocumentMeta[] {
    return memory.recentDocs;
  }

  public static saveRecentDoc(meta: RecentDocumentMeta, content?: string): void {
    const existing = memory.recentDocs.filter((d) => d.id !== meta.id);
    existing.unshift(meta);
    memory.recentDocs = existing.slice(0, 20);

    if (content !== undefined) {
      memory.docContents.set(meta.id, content);
    }
    if (meta.contentHash) {
      memory.docHashes.set(meta.id, meta.contentHash);
    }

    localFallback.saveRecentDoc(meta, content);
    currentAdapter.saveRecentDoc(meta, content).catch(() => {});
  }

  public static getDocContent(documentId: string): string | null {
    if (memory.docContents.has(documentId)) {
      return memory.docContents.get(documentId)!;
    }
    try {
      const content = localStorage.getItem(`fox_doc_content_${documentId}`);
      if (content) {
        memory.docContents.set(documentId, content);
        return content;
      }
    } catch {}
    return null;
  }

  public static removeRecentDoc(documentId: string): void {
    memory.recentDocs = memory.recentDocs.filter((d) => d.id !== documentId);
    memory.docContents.delete(documentId);
    memory.chatMessages.delete(documentId);
    memory.readingPositions.delete(documentId);
    memory.docHashes.delete(documentId);

    localFallback.removeRecentDoc(documentId);
    currentAdapter.removeRecentDoc(documentId).catch(() => {});
  }

  /**
   * Clear the in-memory caches for a document so reads fall through to the
   * persistent adapters again (used to verify that deletion really removed
   * every associated record).
   */
  public static clearDocumentCache(documentId: string): void {
    memory.docContents.delete(documentId);
    memory.chatMessages.delete(documentId);
    memory.readingPositions.delete(documentId);
    memory.docHashes.delete(documentId);
  }

  /**
   * One-shot cleanup for legacy orphaned document records (content, chat,
   * position, hash) left behind by older builds. Returns number of document
   * IDs that were pruned.
   */
  public static async pruneOrphanedDocumentData(): Promise<number> {
    return idbAdapter.pruneOrphanedDocumentData();
  }
}

// Start async initialization
initPromise = initAsyncStorage();
