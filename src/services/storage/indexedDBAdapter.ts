import { IStorageAdapter } from './types';
import { ProviderConfig, ChatMessage, RecentDocumentMeta, ThemeMode } from '../../types';

const DB_NAME = 'FoxStorageDB';
const DB_VERSION = 1;

const STORES = {
  PREFERENCES: 'preferences',
  DOCUMENTS: 'documents',
  MESSAGES: 'messages',
  POSITIONS: 'positions',
  CONFIGS: 'configs',
};

/**
 * The `documents` store is keyed by `keyPath: 'id'` (see init()).
 * IndexedDB rejects out-of-line keys on a keyPath store (DataError), so every
 * document-scoped record is wrapped in a plain object carrying its own `id`.
 * These shapes are persisted on disk — keep them stable.
 */
interface RecentDocsRecord {
  id: 'all_recent';
  value: RecentDocumentMeta[];
}

interface DocContentRecord {
  id: string; // content_<documentId>
  value: string;
}

/** Alias used when reading the recent-docs record back. */
type RecentDocListRecord = RecentDocsRecord;

export class IndexedDBAdapter implements IStorageAdapter {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  public async init(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise((resolve) => {
      if (typeof window === 'undefined' || !window.indexedDB) {
        resolve();
        return;
      }

      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORES.PREFERENCES)) {
          db.createObjectStore(STORES.PREFERENCES);
        }
        if (!db.objectStoreNames.contains(STORES.DOCUMENTS)) {
          db.createObjectStore(STORES.DOCUMENTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.MESSAGES)) {
          db.createObjectStore(STORES.MESSAGES);
        }
        if (!db.objectStoreNames.contains(STORES.POSITIONS)) {
          db.createObjectStore(STORES.POSITIONS);
        }
        if (!db.objectStoreNames.contains(STORES.CONFIGS)) {
          db.createObjectStore(STORES.CONFIGS);
        }
      };

      request.onsuccess = () => {
        this.db = request.result;
        resolve();
      };

      request.onerror = () => {
        console.warn('[IndexedDBAdapter] Failed to open IndexedDB, falling back:', request.error);
        resolve(); // resolve so app continues with fallback
      };
    });

    return this.initPromise;
  }

  private async getStoreValue<T>(storeName: string, key: IDBValidKey): Promise<T | null> {
    await this.init();
    if (!this.db) return null;

    return new Promise((resolve) => {
      try {
        const tx = this.db!.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  /** Close the underlying database connection (used by tests to release handles). */
  public close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
      this.initPromise = null;
    }
  }

  private async setStoreValue<T>(storeName: string, key: IDBValidKey, value: T): Promise<void> {
    await this.init();
    if (!this.db) return;

    return new Promise((resolve) => {
      try {
        const tx = this.db!.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        // The `documents` store is keyPath: 'id', so values carry their own key
        // and must NOT be passed with an out-of-line key (IndexedDB throws
        // DataError otherwise). All other stores are out-of-line keyed.
        if (store.keyPath) {
          store.put(value);
        } else {
          store.put(value, key);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  /**
   * Read a document-scoped record (wrapped as { id, value } because the
   * `documents` store uses keyPath: 'id'). Legacy plain-string records are
   * still accepted when reading.
   */
  private async getDocRecord<T>(id: string): Promise<T | null> {
    const raw = await this.getStoreValue<DocContentRecord | T>(STORES.DOCUMENTS, id);
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'object' && (raw as DocContentRecord).id === id && 'value' in (raw as DocContentRecord)) {
      return (raw as DocContentRecord).value as T;
    }
    return raw as T;
  }

  private async setDocRecord<T>(id: string, value: T): Promise<void> {
    await this.setStoreValue(STORES.DOCUMENTS, id, { id, value } as DocContentRecord);
  }

  /**
   * Delete records from several stores atomically (one transaction per store
   * group where possible). Failures are swallowed — deletion is best effort
   * and must never throw into UI flows.
   */
  private async deleteDocumentRecords(documentId: string): Promise<void> {
    await this.init();
    if (!this.db) return;

    const run = (storeNames: string[], keys: IDBValidKey[]): Promise<void> =>
      new Promise((resolve) => {
        try {
          const tx = this.db!.transaction(storeNames, 'readwrite');
          for (const storeName of storeNames) {
            const store = tx.objectStore(storeName);
            for (const key of keys) {
              try {
                store.delete(key);
              } catch {
                // Ignore individual key errors; continue with the rest
              }
            }
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });

    await run(
      [STORES.MESSAGES, STORES.POSITIONS, STORES.PREFERENCES, STORES.DOCUMENTS],
      [
        documentId, // messages / positions keyed by documentId
        `hash_${documentId}`, // preferences doc hash
        `content_${documentId}`, // documents content record
      ]
    );
  }

  public async getTheme(): Promise<ThemeMode> {
    const val = await this.getStoreValue<ThemeMode>(STORES.PREFERENCES, 'theme');
    if (val === 'light' || val === 'dark' || val === 'system') return val;
    return 'system';
  }

  public async saveTheme(theme: ThemeMode): Promise<void> {
    await this.setStoreValue(STORES.PREFERENCES, 'theme', theme);
  }

  public async getTocOpen(): Promise<boolean> {
    const val = await this.getStoreValue<boolean>(STORES.PREFERENCES, 'tocOpen');
    return Boolean(val);
  }

  public async saveTocOpen(open: boolean): Promise<void> {
    await this.setStoreValue(STORES.PREFERENCES, 'tocOpen', open);
  }

  public async getReduceMotion(): Promise<boolean> {
    const val = await this.getStoreValue<boolean>(STORES.PREFERENCES, 'reduceMotion');
    if (val !== null) return val;
    return (
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    );
  }

  public async saveReduceMotion(reduce: boolean): Promise<void> {
    await this.setStoreValue(STORES.PREFERENCES, 'reduceMotion', reduce);
  }

  public async getProviderConfigs(): Promise<ProviderConfig[]> {
    const configs = await this.getStoreValue<ProviderConfig[]>(STORES.CONFIGS, 'providerConfigs');
    return configs || [];
  }

  public async saveProviderConfigs(configs: ProviderConfig[]): Promise<void> {
    await this.setStoreValue(STORES.CONFIGS, 'providerConfigs', configs);
  }

  public async getActiveConfigId(): Promise<string | null> {
    return this.getStoreValue<string>(STORES.CONFIGS, 'activeConfigId');
  }

  public async saveActiveConfigId(id: string | null): Promise<void> {
    await this.setStoreValue(STORES.CONFIGS, 'activeConfigId', id);
  }

  public async getMessages(documentId: string): Promise<ChatMessage[]> {
    const messages = await this.getStoreValue<ChatMessage[]>(STORES.MESSAGES, documentId);
    return messages || [];
  }

  public async saveMessages(documentId: string, messages: ChatMessage[]): Promise<void> {
    await this.setStoreValue(STORES.MESSAGES, documentId, messages);
  }

  public async getReadingPosition(documentId: string): Promise<{ progress: number; scrollTop: number }> {
    const pos = await this.getStoreValue<{ progress: number; scrollTop: number }>(STORES.POSITIONS, documentId);
    return pos || { progress: 0, scrollTop: 0 };
  }

  public async saveReadingPosition(documentId: string, progress: number, scrollTop: number): Promise<void> {
    await this.setStoreValue(STORES.POSITIONS, documentId, { progress, scrollTop });
  }

  public async getDocHash(documentId: string): Promise<string | null> {
    return this.getStoreValue<string>(STORES.PREFERENCES, `hash_${documentId}`);
  }

  public async saveDocHash(documentId: string, hash: string): Promise<void> {
    await this.setStoreValue(STORES.PREFERENCES, `hash_${documentId}`, hash);
  }

  public async getRecentDocs(): Promise<RecentDocumentMeta[]> {
    const raw = await this.getStoreValue<RecentDocListRecord>(STORES.DOCUMENTS, 'all_recent');
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object' && Array.isArray((raw as RecentDocListRecord).value)) {
      return (raw as RecentDocListRecord).value;
    }
    return [];
  }

  public async saveRecentDoc(meta: RecentDocumentMeta, content?: string): Promise<void> {
    const existing = await this.getRecentDocs();
    const filtered = existing.filter((d) => d.id !== meta.id);
    filtered.unshift(meta);
    const trimmed = filtered.slice(0, 30);

    await this.setDocRecord<RecentDocumentMeta[]>('all_recent', trimmed);
    if (content !== undefined) {
      await this.setDocRecord<string>(`content_${meta.id}`, content);
    }
  }

  public async getDocContent(documentId: string): Promise<string | null> {
    const value = await this.getDocRecord<string>(`content_${documentId}`);
    return typeof value === 'string' ? value : null;
  }

  /**
   * Remove a document from the recent list and delete every record tied to it
   * (content, chat history, reading position, content hash) so nothing can be
   * recovered afterwards. Mirrors LocalStorageAdapter.removeRecentDoc().
   */
  public async removeRecentDoc(documentId: string): Promise<void> {
    const existing = await this.getRecentDocs();
    const filtered = existing.filter((d) => d.id !== documentId);
    await this.setDocRecord<RecentDocumentMeta[]>('all_recent', filtered);
    await this.deleteDocumentRecords(documentId);
  }

  /**
   * One-shot cleanup for residents left behind by older builds whose
   * removeRecentDoc() only removed the recent-list entry. Deletes content,
   * messages, positions and hashes for any document ID that is no longer in
   * the recent list. Safe to call on every startup (idempotent).
   */
  public async pruneOrphanedDocumentData(): Promise<number> {
    await this.init();
    if (!this.db) return 0;

    const recent = await this.getRecentDocs();
    const liveIds = new Set(recent.map((d) => d.id));

    const collectKeys = (storeName: string): Promise<IDBValidKey[]> =>
      new Promise((resolve) => {
        try {
          const tx = this.db!.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).getAllKeys();
          req.onsuccess = () => resolve(req.result as IDBValidKey[]);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });

    const stale = new Set<string>();
    for (const key of await collectKeys(STORES.MESSAGES)) {
      if (typeof key === 'string' && !liveIds.has(key)) stale.add(key);
    }
    for (const key of await collectKeys(STORES.POSITIONS)) {
      if (typeof key === 'string' && !liveIds.has(key)) stale.add(key);
    }
    for (const key of await collectKeys(STORES.DOCUMENTS)) {
      if (typeof key === 'string' && key.startsWith('content_')) {
        const docId = key.slice('content_'.length);
        if (!liveIds.has(docId)) stale.add(docId);
      }
    }
    for (const key of await collectKeys(STORES.PREFERENCES)) {
      if (typeof key === 'string' && key.startsWith('hash_')) {
        const docId = key.slice('hash_'.length);
        if (!liveIds.has(docId)) stale.add(docId);
      }
    }

    for (const docId of stale) {
      await this.deleteDocumentRecords(docId);
    }
    return stale.size;
  }
}
