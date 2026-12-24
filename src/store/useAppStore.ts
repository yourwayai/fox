import { create } from 'zustand';
import {
  ActiveDocument,
  SelectionContext,
  ChatMessage,
  ProviderConfig,
  FoxEarState,
  RecentDocumentMeta,
  DocScopeMode,
  ThemeMode,
  Language,
  SettingsTab,
  PromptActionType,
  PromptAction,
  WorkspaceNode,
  WorkspaceState,
} from '../types';
import { StorageService, type CredentialSyncResult } from '../services/storageService';
import { AIService } from '../services/aiService';
import { computeContentHash, getPresetPrompt, buildDocumentId } from '../utils/contextExtractor';
import {
  buildWorkspaceTreeFromRelativeFiles,
  pickDefaultWorkspaceFile,
  isMarkdownFileName,
  shouldIgnoreWorkspaceDir,
} from '../utils/workspaceTree';
import { setI18nLanguage, t } from '../i18n';
import {
  isTauriApp,
  openMarkdownFileNative,
  readMarkdownFileFromPath,
  openWorkspaceFolderNative,
  scanWorkspaceMarkdownNative,
  readWorkspaceFileNative,
  writeMarkdownFileNative,
  registerWebWorkspaceFiles,
  readWebWorkspaceFile,
  clearWebWorkspaceFiles,
  type WriteConflictDetails,
} from '../utils/tauriBridge';

interface SendQuestionOptions {
  quoteOverride?: SelectionContext | null;
  forceOverBudget?: boolean;
  scopeOverride?: DocScopeMode;
}

interface AppState {
  // Document state
  activeDocument: ActiveDocument | null;

  // External-edit conflict (Task 20): present when Fox refused to overwrite a
  // file that another program changed since it was opened. The UI offers
  // overwrite / reload / merge.
  pendingWriteConflict:
    | (WriteConflictDetails & {
        attemptedContent: string;
        docId: string;
        /** True when the attempt came from applying an AI patch (enables undo after overwrite). */
        fromPatch?: boolean;
      })
    | null;
  recentDocs: RecentDocumentMeta[];
  readingProgress: number;
  readingScrollTop: number;
  contentUpdatedNotice: boolean;
  dismissContentUpdatedNotice: () => void;
  setActiveDocument: (doc: ActiveDocument | null, saveToRecent?: boolean) => void;
  openRecentDocument: (docId: string) => Promise<void>;
  openNativeFile: () => Promise<void>;
  openFileSignal: number;
  triggerOpenFile: () => void;
  removeRecentDocument: (docId: string) => void;
  setScrollPosition: (progress: number, scrollTop: number) => void;

  // Selection & context scope state
  activeQuote: SelectionContext | null;
  setActiveQuote: (quote: SelectionContext | null) => void;
  docScopeMode: DocScopeMode;
  setDocScopeMode: (mode: DocScopeMode) => void;

  // Draft input & Preview Modal state
  draftQuestion: string;
  setDraftQuestion: (val: string) => void;
  isPreviewOpen: boolean;
  setIsPreviewOpen: (open: boolean) => void;

  // Chat conversation & unified actions
  messages: ChatMessage[];
  clearMessages: () => void;
  sendQuestion: (customPrompt?: string, options?: SendQuestionOptions) => Promise<void>;
  explainSelection: (quote: SelectionContext) => Promise<void>;
  executePromptAction: (quote: SelectionContext, action: PromptActionType) => Promise<void>;
  retryLastMessage: () => Promise<void>;
  regenerateAnswer: (assistantMessageId: string, targetConfigId?: string) => Promise<void>;
  stopGeneration: () => void;

  // Domain Privacy Confirmation (Planning Sec 7.2)
  pendingDomainConfirm: { domain: string; onConfirm: () => void } | null;
  setPendingDomainConfirm: (val: { domain: string; onConfirm: () => void } | null) => void;
  confirmDomain: (domain: string, remember: boolean) => void;

  // Remote Image Privacy Gate (Planning Sec 4.2 & 7.2)
  trustedImageDomains: string[];
  trustImageDomain: (domain: string) => void;
  untrustImageDomain: (domain: string) => void;
  clearTrustedImageDomains: () => void;

  // Custom prompt actions (Planning Task 6)
  promptActions: PromptAction[];
  setPromptActions: (actions: PromptAction[]) => void;
  addPromptAction: (action: Omit<PromptAction, 'id'>) => void;
  updatePromptAction: (id: string, updates: Partial<PromptAction>) => void;
  deletePromptAction: (id: string) => void;
  resetPromptActions: () => void;

  // AI Provider settings
  providerConfigs: ProviderConfig[];
  activeConfigId: string | null;
  setProviderConfigs: (configs: ProviderConfig[]) => Promise<CredentialSyncResult>;
  setActiveConfigId: (id: string) => void;
  getActiveConfig: () => ProviderConfig | undefined;

  // Fox Mascot states
  foxEarState: FoxEarState;
  setFoxEarState: (state: FoxEarState) => void;
  focusInputSignal: number;
  triggerFocusInput: () => void;

  // Quote reverse highlight signal
  highlightQuoteText: string | null;
  highlightSignal: number;
  scrollToQuote: (text: string) => void;

  // UI state
  splitRatio: number;
  setSplitRatio: (ratio: number) => void;
  isSettingsOpen: boolean;
  settingsTab: SettingsTab;
  setIsSettingsOpen: (open: boolean, tab?: SettingsTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  reduceMotion: boolean;
  setReduceMotion: (reduce: boolean) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  language: Language;
  setLanguage: (language: Language) => void;
  isTocOpen: boolean;
  setIsTocOpen: (open: boolean) => void;

  // Workspace Folder (Phase C Task 9)
  workspace: WorkspaceState | null;
  isWorkspaceOpen: boolean;
  isWorkspaceLoading: boolean;
  workspaceError: string | null;
  openFolderSignal: number;
  setIsWorkspaceOpen: (open: boolean) => void;
  triggerOpenFolder: () => void;
  openNativeWorkspaceFolder: () => Promise<void>;
  loadWebWorkspaceFiles: (fileList: FileList) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  closeWorkspace: () => void;
  openWorkspaceFile: (node: WorkspaceNode) => Promise<void>;

  // Lightweight Edit Mode & AI Diff/Patch (Phase C Task 10)
  isEditMode: boolean;
  editDraftContent: string;
  isSavingEdit: boolean;
  editSaveNotice: string | null;
  lastPrePatchSnapshot: {
    docId: string;
    content: string;
    writtenToDisk: boolean;
  } | null;
  pendingPatchModal: {
    messageId: string;
    assistantContent: string;
    quoteText?: string;
  } | null;
  setIsEditMode: (edit: boolean) => void;
  setEditDraftContent: (content: string) => void;
  clearEditSaveNotice: () => void;
  saveDocumentContent: (
    newContent: string,
    options?: { fromPatch?: boolean }
  ) => Promise<{ ok: boolean; writtenToDisk: boolean; message: string }>;
  openPatchModal: (payload: {
    messageId: string;
    assistantContent: string;
    quoteText?: string;
  }) => void;
  closePatchModal: () => void;
  undoLastPatch: () => Promise<void>;
  dismissLastPatchBanner: () => void;

  // External-edit conflict resolution (Task 20)
  /** Force-write the attempted content over the externally modified file. */
  resolveWriteConflictOverwrite: () => Promise<void>;
  /** Discard local changes and load the externally modified file into the editor. */
  resolveWriteConflictReload: () => Promise<void>;
  /** Replace the draft with an auto-merged version combining local + external changes. */
  resolveWriteConflictMerge: () => void;
  dismissWriteConflict: () => void;
}

let scrollPersistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingScrollSave: { docId: string; progress: number; scrollTop: number } | null = null;

/**
 * Build a conservative merged draft when the user picks "合并" in the
 * external-modification conflict banner.
 *
 * `base` is the content Fox originally opened, `external` is what is now on
 * disk, `local` is the attempted (unsaved) edit. We start from the external
 * content (which is already the source of truth on disk), then re-insert any
 * lines the local edit added that are not already represented in the external
 * content, and keep lines the external edit removed that the local side did
 * not touch (i.e. were part of the base). The user reviews the result in the
 * editor before saving, so a safe superset beats silently dropping either side.
 */
function mergeExternalAndLocalContent(base: string, external: string, local: string): string {
  if (external === local) return external;
  const externalLines = external.split('\n');
  const localLines = local.split('\n');
  const baseLines = base.split('\n');
  const externalSet = new Set(externalLines);
  const baseSet = new Set(baseLines);

  // Lines introduced by the local edit (not present in external nor base).
  const localAdditions = localLines.filter(
    (line) => line.trim() !== '' && !externalSet.has(line) && !baseSet.has(line)
  );
  // Lines removed by the external edit that the local edit still expects to
  // exist (they came from the base and remain in the local draft).
  const externalRemovedButLocalKept = baseLines.filter(
    (line) => line.trim() !== '' && !externalSet.has(line) && localLines.includes(line)
  );

  if (localAdditions.length === 0 && externalRemovedButLocalKept.length === 0) {
    return external;
  }

  const merged: string[] = [...externalLines];
  for (const line of externalRemovedButLocalKept) {
    if (!merged.includes(line)) merged.push(line);
  }
  for (const line of localAdditions) {
    if (!merged.includes(line)) merged.push(line);
  }
  return merged.join('\n');
}

function flushPendingScrollSave(get: () => AppState, set: (partial: Partial<AppState>) => void) {
  if (scrollPersistTimer) {
    clearTimeout(scrollPersistTimer);
    scrollPersistTimer = null;
  }
  if (!pendingScrollSave) return;
  const { docId, progress, scrollTop } = pendingScrollSave;
  pendingScrollSave = null;

  StorageService.saveReadingPosition(docId, progress, scrollTop);
  const { recentDocs } = get();
  const idx = recentDocs.findIndex((d) => d.id === docId);
  if (idx >= 0) {
    const updatedMeta: RecentDocumentMeta = {
      ...recentDocs[idx],
      scrollProgress: progress,
      scrollTop,
    };
    StorageService.saveRecentDoc(updatedMeta);
    const nextRecent = [...recentDocs];
    nextRecent[idx] = updatedMeta;
    set({ recentDocs: nextRecent });
  }
}

export function applyThemeToDocument(theme: ThemeMode) {
  if (typeof document === 'undefined') return;
  const isDark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches));

  if (isDark) {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
}

export const useAppStore = create<AppState>((set, get) => {
  const initialConfigs = StorageService.getProviderConfigs();
  const initialActiveId = StorageService.getActiveConfigId() || initialConfigs[0]?.id || null;
  const initialRecentDocs = StorageService.getRecentDocs();
  const initialReduceMotion = StorageService.getReduceMotion();
  const initialTheme = StorageService.getTheme();
  const initialLanguage = StorageService.getLanguage();
  const initialTocOpen = StorageService.getTocOpen();
  const initialWorkspaceOpen = isTauriApp()
    ? Boolean(StorageService.getWorkspaceRootPath() && StorageService.getWorkspaceOpen())
    : false;

  // Apply initial theme immediately to prevent flashing
  applyThemeToDocument(initialTheme);
  setI18nLanguage(initialLanguage);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = initialLanguage === 'zh' ? 'zh-CN' : 'en';
    document.title =
      initialLanguage === 'en'
        ? 'Fox · Markdown AI Reading Companion'
        : 'Fox · Markdown AI 伴读助手';
  }

  if (typeof window !== 'undefined' && window.matchMedia) {
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (get().theme === 'system') {
          applyThemeToDocument('system');
        }
      });
    } catch {
      // Ignore older browser event listener error
    }
  }

  return {
    activeDocument: null,
    recentDocs: initialRecentDocs,
    readingProgress: 0,
    readingScrollTop: 0,
    contentUpdatedNotice: false,
    dismissContentUpdatedNotice: () => set({ contentUpdatedNotice: false }),

    reduceMotion: initialReduceMotion,
    setReduceMotion: (reduce) => {
      StorageService.saveReduceMotion(reduce);
      set({ reduceMotion: reduce });
    },

    setActiveDocument: (doc, saveToRecent = true) => {
      // Flush any unsaved scroll position of the previous document first
      flushPendingScrollSave(get, set);

      if (!doc) {
        set({
          activeDocument: null,
          messages: [],
          readingProgress: 0,
          readingScrollTop: 0,
          contentUpdatedNotice: false,
          activeQuote: null,
          docScopeMode: 'full_doc',
          isEditMode: false,
          editDraftContent: '',
          editSaveNotice: null,
          pendingPatchModal: null,
          lastPrePatchSnapshot: null,
          pendingWriteConflict: null,
        });
        return;
      }

      const prevDocId = get().activeDocument?.id;
      const isSwitchingDoc = prevDocId !== doc.id;

      const contentHash = doc.contentHash || computeContentHash(doc.content);
      const previousHash = StorageService.getDocHash(doc.id);
      const msgs = StorageService.getMessages(doc.id);
      const progress = StorageService.getReadingProgress(doc.id);
      const scrollTop = StorageService.getReadingScrollTop(doc.id);

      const hasVersionChanged = Boolean(
        previousHash && previousHash !== contentHash && msgs.length > 0
      );

      const restoredProgress = progress || doc.scrollProgress || 0;
      const restoredScrollTop = scrollTop || doc.scrollTop || 0;

      const updatedDoc: ActiveDocument = {
        ...doc,
        contentHash,
        scrollProgress: restoredProgress,
        scrollTop: restoredScrollTop,
      };

      set({
        activeDocument: updatedDoc,
        messages: msgs,
        readingProgress: restoredProgress,
        readingScrollTop: restoredScrollTop,
        contentUpdatedNotice: hasVersionChanged,
        activeQuote: null,
        docScopeMode: 'full_doc',
        ...(isSwitchingDoc
          ? {
              isEditMode: false,
              editDraftContent: updatedDoc.content,
              editSaveNotice: null,
              pendingPatchModal: null,
              lastPrePatchSnapshot: null,
              pendingWriteConflict: null,
            }
          : {}),
      });

      if (saveToRecent) {
        const meta: RecentDocumentMeta = {
          id: doc.id,
          name: doc.name,
          filePath: doc.filePath,
          contentHash,
          lastOpenedAt: Date.now(),
          scrollProgress: restoredProgress,
          scrollTop: restoredScrollTop,
          contentPreview: doc.content.slice(0, 100),
        };
        StorageService.saveRecentDoc(meta, doc.content);
        set({ recentDocs: StorageService.getRecentDocs() });
      }
    },

    openRecentDocument: async (docId: string) => {
      flushPendingScrollSave(get, set);
      const recent = get().recentDocs.find((d) => d.id === docId);
      if (!recent) return;

      let content = StorageService.getDocContent(docId);
      let fileContentHash: string | undefined;
      let fileModifiedMs: number | undefined;
      if (recent.filePath && isTauriApp()) {
        try {
          const fresh = await readMarkdownFileFromPath(recent.filePath);
          if (fresh && fresh.content) {
            content = fresh.content;
            fileContentHash = fresh.contentHash;
            fileModifiedMs = fresh.modifiedMs;
          }
        } catch {
          // Fall back to cached content
        }
      }

      if (content !== null) {
        const contentHash = computeContentHash(content);
        get().setActiveDocument(
          {
            id: recent.id,
            name: recent.name,
            filePath: recent.filePath,
            content,
            contentHash,
            fileContentHash,
            fileModifiedMs,
            scrollProgress: recent.scrollProgress,
            scrollTop: recent.scrollTop,
          },
          true
        );
      }
    },

    openNativeFile: async () => {
      if (!isTauriApp()) return;
      const file = await openMarkdownFileNative();
      if (!file) return;

      const contentHash = computeContentHash(file.content);
      const docId = buildDocumentId(file.name, file.content);
      get().setActiveDocument(
        {
          id: docId,
          name: file.name,
          filePath: file.path,
          content: file.content,
          contentHash,
          fileContentHash: file.contentHash,
          fileModifiedMs: file.modifiedMs,
          scrollProgress: 0,
          scrollTop: 0,
        },
        true
      );
    },

    openFileSignal: 0,
    triggerOpenFile: () => {
      if (isTauriApp()) {
        void get().openNativeFile();
      } else {
        set((s) => ({ openFileSignal: s.openFileSignal + 1 }));
      }
    },

    removeRecentDocument: (docId: string) => {
      if (pendingScrollSave?.docId === docId) {
        pendingScrollSave = null;
        if (scrollPersistTimer) {
          clearTimeout(scrollPersistTimer);
          scrollPersistTimer = null;
        }
      }
      StorageService.removeRecentDoc(docId);
      const nextRecent = StorageService.getRecentDocs();
      set({ recentDocs: nextRecent });

      if (get().activeDocument?.id === docId) {
        if (nextRecent.length > 0) {
          get().openRecentDocument(nextRecent[0].id);
        } else {
          set({
            activeDocument: null,
            messages: [],
            readingProgress: 0,
            readingScrollTop: 0,
            contentUpdatedNotice: false,
          });
        }
      }
    },

    setScrollPosition: (progress: number, scrollTop: number) => {
      const { activeDocument, readingProgress } = get();
      if (!activeDocument) return;

      // Only notify React subscribers when percentage changes meaningfully (>= 0.5%) or hits boundaries
      const roundedDiff = Math.abs(progress - readingProgress);
      if (
        roundedDiff >= 0.5 ||
        (progress === 0 && readingProgress !== 0) ||
        (progress >= 99.8 && readingProgress < 99.8)
      ) {
        set({ readingProgress: progress, readingScrollTop: scrollTop });
      }

      // Debounce localStorage persistence so scrolling is 100% non-blocking
      pendingScrollSave = {
        docId: activeDocument.id,
        progress,
        scrollTop,
      };

      if (scrollPersistTimer) clearTimeout(scrollPersistTimer);
      scrollPersistTimer = setTimeout(() => {
        flushPendingScrollSave(get, set);
      }, 250);
    },

    activeQuote: null,
    setActiveQuote: (quote) => set({ activeQuote: quote }),
    docScopeMode: 'full_doc',
    setDocScopeMode: (mode) => set({ docScopeMode: mode }),

    draftQuestion: '',
    setDraftQuestion: (val) => set({ draftQuestion: val }),
    isPreviewOpen: false,
    setIsPreviewOpen: (open) => set({ isPreviewOpen: open }),

    messages: [],
    clearMessages: () => {
      AIService.stopGenerating();
      set({ messages: [], foxEarState: get().getActiveConfig() ? 'ready' : 'unconfigured' });
      const doc = get().activeDocument;
      if (doc) StorageService.saveMessages(doc.id, []);
    },

    stopGeneration: () => {
      AIService.stopGenerating();
      const { messages, activeDocument } = get();
      if (messages.length > 0) {
        const lastIdx = messages.length - 1;
        const last = messages[lastIdx];
        if (last.role === 'assistant' && last.status === 'streaming') {
          const updated: ChatMessage = {
            ...last,
            content: last.content || t('（已手动停止回答）'),
            status: 'done',
            incomplete: true,
          };
          const next = [...messages.slice(0, lastIdx), updated];
          set({ messages: next, foxEarState: 'ready' });
          if (activeDocument) StorageService.saveMessages(activeDocument.id, next);
          return;
        }
      }
      set({ foxEarState: 'ready' });
    },

    sendQuestion: async (customPrompt?: string, options?: SendQuestionOptions) => {
      const state = get();
      const isGenerating = state.foxEarState === 'generating' || state.foxEarState === 'waiting';
      if (isGenerating) return;

      const effectiveQuote =
        options?.quoteOverride !== undefined ? options.quoteOverride : state.activeQuote;
      const effectiveScope = options?.scopeOverride || state.docScopeMode;
      const rawQuestion = (customPrompt !== undefined ? customPrompt : state.draftQuestion).trim();

      if (!rawQuestion && !effectiveQuote) return;

      const config = state.getActiveConfig();
      if (!config || !config.baseUrl.trim() || !config.model.trim()) {
        if (effectiveQuote) {
          set({ activeQuote: effectiveQuote });
        }
        if (customPrompt && !state.draftQuestion) {
          set({ draftQuestion: customPrompt });
        }
        set({ isSettingsOpen: true, settingsTab: 'model' });
        return;
      }

      // Domain privacy check (Planning Doc Section 7.2)
      try {
        const urlObj = new URL(config.baseUrl);
        const hostname = urlObj.hostname;
        const isLocal = AIService.isLocalHostname(hostname);
        const confirmed = StorageService.getConfirmedDomains();
        if (!isLocal && !confirmed.includes(hostname)) {
          set({
            pendingDomainConfirm: {
              domain: hostname,
              onConfirm: () => {
                set({ pendingDomainConfirm: null });
                void get().sendQuestion(customPrompt, options);
              },
            },
          });
          return;
        }
      } catch {
        // Proceed on malformed URL, let AIService report network error
      }

      const finalQuestion =
        rawQuestion ||
        (effectiveQuote ? t('请解释这段内容的核心含义及背景。') : t('请总结这篇文档的核心内容。'));

      const docName = state.activeDocument?.name || t('当前文档');
      const docContent = state.activeDocument?.content || '';
      const targetDocId = state.activeDocument?.id || 'ephemeral_doc';

      // Assemble single-source-of-truth payload & verify budget
      const preview = AIService.assemblePromptPreview({
        documentName: docName,
        documentContent: docContent,
        scrollProgress: state.readingProgress,
        docScopeMode: effectiveScope,
        quote: effectiveQuote,
        userQuestion: finalQuestion,
        history: state.messages,
        budget: config.contextBudget || 4096,
      });

      if (preview.isOverBudget && !options?.forceOverBudget) {
        set({
          activeQuote: effectiveQuote || null,
          draftQuestion: customPrompt !== undefined ? finalQuestion : state.draftQuestion,
          docScopeMode: effectiveScope,
          isPreviewOpen: true,
        });
        return;
      }

      const now = Date.now();
      const userMsg: ChatMessage = {
        id: `msg_usr_${now}`,
        role: 'user',
        content: finalQuestion,
        createdAt: now,
        status: 'done',
        quote: effectiveQuote || undefined,
        scopeLabel: preview.scopeLabel,
        historyTotalCount: preview.historyTotalCount,
        historyTrimmedCount: preview.historyTrimmedCount,
      };

      const assistantMsgId = `msg_asst_${now + 1}`;
      const assistantMsg: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        createdAt: now + 1,
        status: 'streaming',
        modelName: config.model,
      };

      // Authoritative message list scoped to `targetDocId` so document switching never cross-contaminates!
      let sessionMessages: ChatMessage[] = [...state.messages, userMsg, assistantMsg];

      set({
        messages: sessionMessages,
        draftQuestion: customPrompt !== undefined ? state.draftQuestion : '',
        activeQuote: null,
        docScopeMode: 'full_doc',
        isPreviewOpen: false,
        foxEarState: 'waiting',
      });

      if (state.activeDocument) {
        StorageService.saveMessages(targetDocId, sessionMessages);
      }

      let streamSaveTimer: ReturnType<typeof setTimeout> | null = null;
      const scheduleStreamSave = () => {
        if (streamSaveTimer || !state.activeDocument) return;
        streamSaveTimer = setTimeout(() => {
          streamSaveTimer = null;
          StorageService.saveMessages(targetDocId, sessionMessages);
        }, 400);
      };

      const flushStreamSave = () => {
        if (streamSaveTimer) {
          clearTimeout(streamSaveTimer);
          streamSaveTimer = null;
        }
        if (state.activeDocument) {
          StorageService.saveMessages(targetDocId, sessionMessages);
        }
      };

      await AIService.streamChat({
        config,
        apiMessages: preview.apiMessages,
        onChunk: (delta) => {
          const lastIdx = sessionMessages.length - 1;
          const prevAsst = sessionMessages[lastIdx];
          if (!prevAsst || prevAsst.id !== assistantMsgId) return;

          const updatedAsst: ChatMessage = {
            ...prevAsst,
            content: prevAsst.content + delta,
            status: 'streaming',
          };
          sessionMessages = [...sessionMessages.slice(0, lastIdx), updatedAsst];

          if (get().activeDocument?.id === targetDocId) {
            set({ messages: sessionMessages, foxEarState: 'generating' });
          } else {
            set({ foxEarState: 'generating' });
          }
          scheduleStreamSave();
        },
        onFinish: (reason) => {
          const lastIdx = sessionMessages.length - 1;
          const prevAsst = sessionMessages[lastIdx];
          if (prevAsst && prevAsst.id === assistantMsgId) {
            const stopped = reason === 'stopped';
            const updatedAsst: ChatMessage = {
              ...prevAsst,
              content:
                prevAsst.content ||
                (stopped ? t('（已手动停止回答）') : t('（未返回内容）')),
              status: 'done',
              ...(stopped ? { incomplete: true } : {}),
            };
            sessionMessages = [...sessionMessages.slice(0, lastIdx), updatedAsst];
          }
          flushStreamSave();

          if (get().activeDocument?.id === targetDocId) {
            set({ messages: sessionMessages, foxEarState: 'ready' });
          } else {
            set({ foxEarState: 'ready' });
          }
        },
        onError: (errMsg) => {
          const lastIdx = sessionMessages.length - 1;
          const prevAsst = sessionMessages[lastIdx];
          if (prevAsst && prevAsst.id === assistantMsgId) {
            const updatedAsst: ChatMessage = {
              ...prevAsst,
              status: 'error',
              errorMessage: errMsg,
            };
            sessionMessages = [...sessionMessages.slice(0, lastIdx), updatedAsst];
          }
          flushStreamSave();

          if (get().activeDocument?.id === targetDocId) {
            set({ messages: sessionMessages, foxEarState: 'error' });
          } else {
            set({ foxEarState: 'error' });
          }
        },
      });
    },

    explainSelection: async (quote: SelectionContext) => {
      await get().sendQuestion(t('请解释这段内容的核心含义及背景。'), {
        quoteOverride: quote,
      });
    },

    executePromptAction: async (quote: SelectionContext, action: PromptActionType) => {
      const prompt = getPresetPrompt(action, get().promptActions);
      await get().sendQuestion(prompt, {
        quoteOverride: quote,
      });
    },

    regenerateAnswer: async (assistantMessageId: string, targetConfigId?: string) => {
      const state = get();
      const isGenerating = state.foxEarState === 'generating' || state.foxEarState === 'waiting';
      if (isGenerating || state.messages.length === 0) return;

      if (targetConfigId && targetConfigId !== state.activeConfigId) {
        get().setActiveConfigId(targetConfigId);
      }

      const asstIdx = state.messages.findIndex((m) => m.id === assistantMessageId);
      if (asstIdx < 0) return;

      let userIdx = -1;
      for (let i = asstIdx - 1; i >= 0; i--) {
        if (state.messages[i].role === 'user') {
          userIdx = i;
          break;
        }
      }
      if (userIdx < 0) return;

      const userToRetry = state.messages[userIdx];
      const priorMessages = state.messages.slice(0, userIdx);

      set({ messages: priorMessages });
      if (state.activeDocument) {
        StorageService.saveMessages(state.activeDocument.id, priorMessages);
      }

      await get().sendQuestion(userToRetry.content, {
        quoteOverride: userToRetry.quote || null,
        forceOverBudget: true,
      });
    },

    retryLastMessage: async () => {
      const state = get();
      const lastAsst = [...state.messages].reverse().find((m) => m.role === 'assistant');
      if (lastAsst) {
        await get().regenerateAnswer(lastAsst.id);
      }
    },

    pendingDomainConfirm: null,
    setPendingDomainConfirm: (val) => set({ pendingDomainConfirm: val }),
    confirmDomain: (domain: string, remember: boolean) => {
      if (remember) {
        StorageService.saveConfirmedDomain(domain);
      }
      const pending = get().pendingDomainConfirm;
      if (pending && pending.domain === domain) {
        const cb = pending.onConfirm;
        set({ pendingDomainConfirm: null });
        cb();
      }
    },

    // Remote Image Privacy Gate
    trustedImageDomains: StorageService.getTrustedImageDomains(),
    trustImageDomain: (domain: string) => {
      StorageService.saveTrustedImageDomain(domain);
      set({ trustedImageDomains: StorageService.getTrustedImageDomains() });
    },
    untrustImageDomain: (domain: string) => {
      StorageService.removeTrustedImageDomain(domain);
      set({ trustedImageDomains: StorageService.getTrustedImageDomains() });
    },
    clearTrustedImageDomains: () => {
      StorageService.clearTrustedImageDomains();
      set({ trustedImageDomains: [] });
    },

    // Custom prompt actions
    promptActions: StorageService.getPromptActions(),
    setPromptActions: (actions: PromptAction[]) => {
      StorageService.savePromptActions(actions);
      set({ promptActions: actions });
    },
    addPromptAction: (actionData: Omit<PromptAction, 'id'>) => {
      const newAction: PromptAction = {
        ...actionData,
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        builtin: false,
        enabled: actionData.enabled ?? true,
      };
      const updated = [...get().promptActions, newAction];
      StorageService.savePromptActions(updated);
      set({ promptActions: updated });
    },
    updatePromptAction: (id: string, updates: Partial<PromptAction>) => {
      const updated = get().promptActions.map((a) => (a.id === id ? { ...a, ...updates } : a));
      StorageService.savePromptActions(updated);
      set({ promptActions: updated });
    },
    deletePromptAction: (id: string) => {
      const updated = get().promptActions.filter((a) => a.id !== id);
      StorageService.savePromptActions(updated);
      set({ promptActions: updated });
    },
    resetPromptActions: () => {
      const defaults = StorageService.resetPromptActions();
      set({ promptActions: defaults });
    },

    providerConfigs: initialConfigs,
    activeConfigId: initialActiveId,
    setProviderConfigs: async (configs) => {
      const prev = get().providerConfigs;
      // Sync Keychain first; if a save/delete fails, keep the previous state
      // intact so the UI can report the failure instead of pretending success.
      const syncResult = await StorageService.syncProviderCredentials(prev, configs);
      if (!syncResult.ok) {
        return syncResult;
      }
      StorageService.saveProviderConfigs(configs);
      set({ providerConfigs: configs });
      const currentActive = get().activeConfigId;
      if ((!currentActive || !configs.some((c) => c.id === currentActive)) && configs.length > 0) {
        get().setActiveConfigId(configs[0].id);
      } else if (configs.length === 0) {
        set({ activeConfigId: null, foxEarState: 'unconfigured' });
      }
      return syncResult;
    },
    setActiveConfigId: (id) => {
      StorageService.setActiveConfigId(id);
      set({ activeConfigId: id, foxEarState: 'ready' });
    },
    getActiveConfig: () => {
      const { providerConfigs, activeConfigId } = get();
      return providerConfigs.find((c) => c.id === activeConfigId) || providerConfigs[0];
    },

    foxEarState: initialConfigs.length > 0 ? 'ready' : 'unconfigured',
    setFoxEarState: (state) => set({ foxEarState: state }),
    focusInputSignal: 0,
    triggerFocusInput: () => set((s) => ({ focusInputSignal: s.focusInputSignal + 1 })),

    highlightQuoteText: null,
    highlightSignal: 0,
    scrollToQuote: (text: string) =>
      set((s) => ({ highlightQuoteText: text, highlightSignal: s.highlightSignal + 1 })),

    splitRatio: 0.38,
    setSplitRatio: (ratio) => set({ splitRatio: ratio }),
    isSettingsOpen: false,
    settingsTab: 'model',
    setIsSettingsOpen: (open, tab) =>
      set(tab ? { isSettingsOpen: open, settingsTab: tab } : { isSettingsOpen: open }),
    setSettingsTab: (tab) => set({ settingsTab: tab }),

    theme: initialTheme,
    setTheme: (theme) => {
      StorageService.saveTheme(theme);
      applyThemeToDocument(theme);
      set({ theme });
    },

    language: initialLanguage,
    setLanguage: (language) => {
      StorageService.saveLanguage(language);
      setI18nLanguage(language);
      if (typeof document !== 'undefined') {
        document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
        document.title =
          language === 'en'
            ? 'Fox · Markdown AI Reading Companion'
            : 'Fox · Markdown AI 伴读助手';
      }
      set({ language });
    },

    isTocOpen: initialTocOpen,
    setIsTocOpen: (open) => {
      StorageService.saveTocOpen(open);
      set({ isTocOpen: open });
    },

    workspace: null,
    isWorkspaceOpen: initialWorkspaceOpen,
    isWorkspaceLoading: false,
    workspaceError: null,
    openFolderSignal: 0,

    setIsWorkspaceOpen: (open) => {
      StorageService.saveWorkspaceOpen(open);
      set({ isWorkspaceOpen: open });
    },

    triggerOpenFolder: () => {
      if (isTauriApp()) {
        void get().openNativeWorkspaceFolder();
      } else {
        set((s) => ({ openFolderSignal: s.openFolderSignal + 1 }));
      }
    },

    openNativeWorkspaceFolder: async () => {
      if (!isTauriApp()) return;
      const folderPath = await openWorkspaceFolderNative();
      if (!folderPath) return;

      set({ isWorkspaceLoading: true, workspaceError: null });
      const scanned = await scanWorkspaceMarkdownNative(folderPath);
      if (!scanned) {
        set({
          isWorkspaceLoading: false,
          workspaceError: t('扫描文件夹失败，请确认目录权限后重试。'),
        });
        return;
      }

      clearWebWorkspaceFiles();
      StorageService.saveWorkspaceRootPath(scanned.rootPath);
      StorageService.saveWorkspaceOpen(true);
      set({
        workspace: scanned,
        isWorkspaceOpen: true,
        isWorkspaceLoading: false,
        workspaceError: null,
      });

      const currentDoc = get().activeDocument;
      if (!currentDoc || currentDoc.id === 'sample_readme') {
        const defaultFile = pickDefaultWorkspaceFile(scanned.nodes);
        if (defaultFile) {
          await get().openWorkspaceFile(defaultFile);
        }
      }
    },

    loadWebWorkspaceFiles: async (fileList: FileList) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      set({ isWorkspaceLoading: true, workspaceError: null });

      const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || files[0].name;
      const rootName = firstRel.split('/')[0] || t('工作区文件夹');

      const entries: Array<{ relativePath: string; path: string; size?: number }> = [];
      const cacheEntries: Array<{ relativePath: string; file: File }> = [];

      for (const file of files) {
        const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const parts = rawRel.replace(/\\/g, '/').split('/').filter(Boolean);
        const relWithoutRoot = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
        if (!relWithoutRoot) continue;
        if (!isMarkdownFileName(file.name)) continue;
        if (parts.slice(1, -1).some((seg) => shouldIgnoreWorkspaceDir(seg))) continue;

        entries.push({
          relativePath: relWithoutRoot,
          path: rawRel,
          size: file.size,
        });
        cacheEntries.push({
          relativePath: relWithoutRoot,
          file,
        });
      }

      registerWebWorkspaceFiles(cacheEntries);
      const workspaceState = buildWorkspaceTreeFromRelativeFiles(entries, rootName, rootName, true);

      StorageService.saveWorkspaceRootPath(null);
      StorageService.saveWorkspaceOpen(true);
      set({
        workspace: workspaceState,
        isWorkspaceOpen: true,
        isWorkspaceLoading: false,
        workspaceError: null,
      });

      const currentDoc = get().activeDocument;
      if (!currentDoc || currentDoc.id === 'sample_readme') {
        const defaultFile = pickDefaultWorkspaceFile(workspaceState.nodes);
        if (defaultFile) {
          await get().openWorkspaceFile(defaultFile);
        }
      }
    },

    refreshWorkspace: async () => {
      const ws = get().workspace;
      if (!ws) return;
      if (ws.isWebSession || !isTauriApp()) {
        get().triggerOpenFolder();
        return;
      }

      set({ isWorkspaceLoading: true, workspaceError: null });
      const scanned = await scanWorkspaceMarkdownNative(ws.rootPath);
      if (!scanned) {
        set({
          isWorkspaceLoading: false,
          workspaceError: t('刷新工作区失败，原目录可能已被移动或删除。'),
        });
        return;
      }

      set({
        workspace: scanned,
        isWorkspaceLoading: false,
        workspaceError: null,
      });
    },

    closeWorkspace: () => {
      clearWebWorkspaceFiles();
      StorageService.saveWorkspaceRootPath(null);
      StorageService.saveWorkspaceOpen(false);
      set({
        workspace: null,
        isWorkspaceOpen: false,
        workspaceError: null,
      });
    },

    openWorkspaceFile: async (node: WorkspaceNode) => {
      if (node.isDir) return;
      const ws = get().workspace;

      let loaded: { path: string; name: string; content: string; contentHash?: string; modifiedMs?: number } | null = null;
      if (ws?.isWebSession || !isTauriApp()) {
        loaded = await readWebWorkspaceFile(node.relativePath);
      } else if (ws) {
        loaded = await readWorkspaceFileNative(ws.rootPath, node.path);
      }

      if (!loaded) {
        set({
          workspaceError: t('无法读取文件 "{name}"，请确认文件仍然存在。', {
            name: node.name,
          }),
        });
        return;
      }

      set({ workspaceError: null });
      const contentHash = computeContentHash(loaded.content);
      const docId = buildDocumentId(loaded.name, loaded.content, node.relativePath);
      get().setActiveDocument(
        {
          id: docId,
          name: loaded.name,
          filePath: loaded.path,
          workspaceRoot: ws && !ws.isWebSession ? ws.rootPath : undefined,
          content: loaded.content,
          contentHash,
          fileContentHash: loaded.contentHash,
          fileModifiedMs: loaded.modifiedMs,
          scrollProgress: 0,
          scrollTop: 0,
        },
        true
      );
    },

    // Lightweight Edit Mode & AI Diff/Patch (Phase C Task 10)
    isEditMode: false,
    editDraftContent: '',
    isSavingEdit: false,
    editSaveNotice: null,
    lastPrePatchSnapshot: null,
    pendingPatchModal: null,
    pendingWriteConflict: null,

    setIsEditMode: (edit) => {
      if (edit) {
        const currentContent = get().activeDocument?.content || '';
        set({
          isEditMode: true,
          editDraftContent: currentContent,
          editSaveNotice: null,
        });
      } else {
        set({
          isEditMode: false,
          editSaveNotice: null,
        });
      }
    },

    setEditDraftContent: (content) => set({ editDraftContent: content }),
    clearEditSaveNotice: () => set({ editSaveNotice: null }),

    saveDocumentContent: async (newContent, options) => {
      const state = get();
      const doc = state.activeDocument;
      if (!doc) {
        return { ok: false, writtenToDisk: false, message: '当前未打开任何文档' };
      }

      const previousContent = doc.content;
      set({ isSavingEdit: true, editSaveNotice: null });

      let writtenToDisk = false;
      let payloadHash: string | undefined = doc.fileContentHash;
      let payloadModifiedMs: number | undefined = doc.fileModifiedMs;

      if (isTauriApp() && doc.filePath) {
        const res = await writeMarkdownFileNative(doc.filePath, newContent, {
          expectedHash: doc.fileContentHash,
          expectedModifiedMs: doc.fileModifiedMs,
        });

        // External modification detected: abort the overwrite and hand the
        // decision to the user (overwrite / reload / merge).
        if (res && !res.ok && res.conflict) {
          const conflict = res.conflict;
          const message = conflict.message || '文件已被外部程序修改，已停止写入以避免覆盖你的内容。';
          set({
            isSavingEdit: false,
            editSaveNotice: message,
            pendingWriteConflict: {
              ...conflict,
              attemptedContent: newContent,
              docId: doc.id,
              fromPatch: options?.fromPatch,
            },
          });
          return { ok: false, writtenToDisk: false, message };
        }

        if (!res || !res.ok) {
          set({
            isSavingEdit: false,
            editSaveNotice: '写回本地源文件失败，请检查文件是否存在或权限是否受限。',
          });
          return {
            ok: false,
            writtenToDisk: false,
            message: '写回本地源文件失败，请检查文件是否存在或权限是否受限。',
          };
        }

        writtenToDisk = true;
        // Remember the new on-disk fingerprint + mtime so Fox's own writes
        // are not mistaken for external edits on the next save.
        payloadHash = res.payload?.contentHash ?? undefined;
        payloadModifiedMs = res.payload?.modifiedMs ?? undefined;
      }

      const nextHash = computeContentHash(newContent);
      const updatedDoc: ActiveDocument = {
        ...doc,
        content: newContent,
        contentHash: nextHash,
        fileContentHash: payloadHash,
        fileModifiedMs: payloadModifiedMs,
      };

      const meta: RecentDocumentMeta = {
        id: updatedDoc.id,
        name: updatedDoc.name,
        filePath: updatedDoc.filePath,
        contentHash: nextHash,
        lastOpenedAt: Date.now(),
        scrollProgress: state.readingProgress,
        scrollTop: state.readingScrollTop,
        contentPreview: newContent.slice(0, 100),
      };
      StorageService.saveDocHash(updatedDoc.id, nextHash);
      StorageService.saveRecentDoc(meta, newContent);

      const message = writtenToDisk
        ? '已保存并写入本地源文件'
        : '已更新当前文档视图（非本地磁盘路径，可点击导出保存 .md）';

      set({
        activeDocument: updatedDoc,
        editDraftContent: newContent,
        recentDocs: StorageService.getRecentDocs(),
        isSavingEdit: false,
        pendingWriteConflict: null,
        contentUpdatedNotice: false,
        editSaveNotice: message,
        lastPrePatchSnapshot: options?.fromPatch
          ? {
              docId: updatedDoc.id,
              content: previousContent,
              writtenToDisk,
            }
          : state.lastPrePatchSnapshot,
      });

      return { ok: true, writtenToDisk, message };
    },

    resolveWriteConflictOverwrite: async () => {
      const conflict = get().pendingWriteConflict;
      const doc = get().activeDocument;
      if (!conflict || !doc || conflict.docId !== doc.id || !doc.filePath) {
        set({ pendingWriteConflict: null });
        return;
      }

      set({ isSavingEdit: true });
      const res = await writeMarkdownFileNative(doc.filePath, conflict.attemptedContent, {
        expectedHash: conflict.actualHash,
        expectedModifiedMs: conflict.actualModifiedMs,
        forceWrite: true,
      });

      if (!res || !res.ok) {
        const message = '覆盖写入失败，请检查文件权限或磁盘状态。';
        set({ isSavingEdit: false, editSaveNotice: message });
        return;
      }

      const nextHash = computeContentHash(conflict.attemptedContent);
      const updatedDoc: ActiveDocument = {
        ...doc,
        content: conflict.attemptedContent,
        contentHash: nextHash,
        fileContentHash: res.payload?.contentHash,
        fileModifiedMs: res.payload?.modifiedMs,
      };
      const meta: RecentDocumentMeta = {
        id: updatedDoc.id,
        name: updatedDoc.name,
        filePath: updatedDoc.filePath,
        contentHash: nextHash,
        lastOpenedAt: Date.now(),
        scrollProgress: get().readingProgress,
        scrollTop: get().readingScrollTop,
        contentPreview: conflict.attemptedContent.slice(0, 100),
      };
      StorageService.saveDocHash(updatedDoc.id, nextHash);
      StorageService.saveRecentDoc(meta, conflict.attemptedContent);

      set({
        activeDocument: updatedDoc,
        editDraftContent: conflict.attemptedContent,
        recentDocs: StorageService.getRecentDocs(),
        pendingWriteConflict: null,
        isSavingEdit: false,
        editSaveNotice: '已覆盖写入本地源文件',
        // Keep the patch undo affordance alive when the forced write came
        // from applying an AI patch: the snapshot records the pre-patch doc
        // content so "撤销上次 Patch" can still restore it.
        lastPrePatchSnapshot: conflict.fromPatch
          ? { docId: updatedDoc.id, content: doc.content, writtenToDisk: true }
          : get().lastPrePatchSnapshot,
      });
    },

    resolveWriteConflictReload: async () => {
      const conflict = get().pendingWriteConflict;
      const doc = get().activeDocument;
      if (!conflict || !doc || conflict.docId !== doc.id) {
        set({ pendingWriteConflict: null });
        return;
      }

      const externalContent = conflict.currentContent;
      const nextHash = computeContentHash(externalContent);
      const updatedDoc: ActiveDocument = {
        ...doc,
        content: externalContent,
        contentHash: nextHash,
        fileContentHash: conflict.actualHash,
        fileModifiedMs: conflict.actualModifiedMs,
      };
      const meta: RecentDocumentMeta = {
        id: updatedDoc.id,
        name: updatedDoc.name,
        filePath: updatedDoc.filePath,
        contentHash: nextHash,
        lastOpenedAt: Date.now(),
        scrollProgress: get().readingProgress,
        scrollTop: get().readingScrollTop,
        contentPreview: externalContent.slice(0, 100),
      };
      StorageService.saveDocHash(updatedDoc.id, nextHash);
      StorageService.saveRecentDoc(meta, externalContent);

      set({
        activeDocument: updatedDoc,
        editDraftContent: externalContent,
        recentDocs: StorageService.getRecentDocs(),
        pendingWriteConflict: null,
        editSaveNotice: '已重新载入磁盘上的最新文件内容（本地未写入的修改已放弃）',
        lastPrePatchSnapshot: null,
      });
    },

    resolveWriteConflictMerge: () => {
      const conflict = get().pendingWriteConflict;
      const doc = get().activeDocument;
      if (!conflict || !doc || conflict.docId !== doc.id) {
        set({ pendingWriteConflict: null });
        return;
      }

      // Merge strategy: keep the external file's current content as the base,
      // then re-apply the lines that only exist in the local attempted edit
      // (a simple 3-way style union so neither side's text is lost). The user
      // reviews the merged draft in the editor before saving.
      const merged = mergeExternalAndLocalContent(
        doc.content,
        conflict.currentContent,
        conflict.attemptedContent
      );

      set({
        // Point the doc's tracked on-disk state at what is actually on disk now
        // so the follow-up save of the merged draft passes the conflict check.
        activeDocument: {
          ...doc,
          fileContentHash: conflict.actualHash,
          fileModifiedMs: conflict.actualModifiedMs,
        },
        isEditMode: true,
        editDraftContent: merged,
        pendingWriteConflict: null,
        editSaveNotice: '已合并外部修改与本地草稿，请检查后点击保存写回',
      });
    },

    dismissWriteConflict: () => set({ pendingWriteConflict: null, isSavingEdit: false }),

    openPatchModal: (payload) => set({ pendingPatchModal: payload }),
    closePatchModal: () => set({ pendingPatchModal: null }),

    undoLastPatch: async () => {
      const snap = get().lastPrePatchSnapshot;
      const doc = get().activeDocument;
      if (!snap || !doc || snap.docId !== doc.id) return;

      await get().saveDocumentContent(snap.content, { fromPatch: false });
      set({
        lastPrePatchSnapshot: null,
        editSaveNotice: snap.writtenToDisk
          ? '已撤销上次 Patch 并恢复本地源文件'
          : '已撤销上次 Patch 并恢复原文档内容',
      });
    },

    dismissLastPatchBanner: () => set({ lastPrePatchSnapshot: null }),
  };
});

// In desktop environment, asynchronously hydrate real API keys from OS Keychain
// and restore previously opened workspace folder if still accessible.
StorageService.waitForInit().then(() => {
  StorageService.hydrateSecureCredentials()
    .then((updated) => {
      if (updated) {
        const fresh = StorageService.getProviderConfigs();
        useAppStore.setState({ providerConfigs: fresh });
      }
    })
    .catch((err) => {
      console.warn('[useAppStore] Failed to hydrate Keychain credentials:', err);
    });

  if (isTauriApp()) {
    const savedWorkspaceRoot = StorageService.getWorkspaceRootPath();
    if (savedWorkspaceRoot) {
      useAppStore.setState({ isWorkspaceLoading: true });
      scanWorkspaceMarkdownNative(savedWorkspaceRoot)
        .then((scanned) => {
          if (scanned) {
            useAppStore.setState({
              workspace: scanned,
              isWorkspaceLoading: false,
              workspaceError: null,
            });
          } else {
            StorageService.saveWorkspaceRootPath(null);
            StorageService.saveWorkspaceOpen(false);
            useAppStore.setState({
              workspace: null,
              isWorkspaceOpen: false,
              isWorkspaceLoading: false,
            });
          }
        })
        .catch(() => {
          useAppStore.setState({ isWorkspaceLoading: false });
        });
    }
  }
});
