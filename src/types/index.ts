export interface ProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  contextBudget: number; // conservative token budget estimate
}

export type FoxEarState = 'unconfigured' | 'ready' | 'waiting' | 'generating' | 'error';

export type DocScopeMode = 'full_doc' | 'viewport_section';

export type ThemeMode = 'system' | 'light' | 'dark';

export type Language = 'zh' | 'en';

export type SettingsTab = 'model' | 'actions' | 'general';

export type BuiltinPromptActionType = 'explain' | 'analogy' | 'deep_dive' | 'code_review';

export type PromptActionType = BuiltinPromptActionType | string;

export interface PromptAction {
  id: string;
  label: string;
  prompt: string;
  icon?: string;
  builtin?: boolean;
  enabled?: boolean;
}

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

export interface SelectionContext {
  id: string;
  text: string;
  headingPath?: string;
  surroundingContext?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: number;
  status: 'idle' | 'streaming' | 'done' | 'error';
  quote?: SelectionContext;
  scopeLabel?: string;
  modelName?: string;
  errorMessage?: string;
  /** True when a streamed answer was stopped before completion (Planning Sec 9.2). */
  incomplete?: boolean;
  /** Valid history count before budget trimming (user messages, Planning Sec 4.5). */
  historyTotalCount?: number;
  /** Oldest history messages omitted by budget trimming (user messages). */
  historyTrimmedCount?: number;
}

export interface RecentDocumentMeta {
  id: string;
  name: string;
  filePath?: string;
  contentHash?: string;
  lastOpenedAt: number;
  scrollProgress: number; // 0 - 100
  scrollTop: number;      // precise pixel position
  contentPreview?: string;
}

export interface ActiveDocument {
  id: string;
  name: string;
  filePath?: string;
  /**
   * Authorized workspace root when the document was opened from a native
   * workspace folder. Local image references may resolve anywhere inside this
   * root; single-file documents fall back to the document's own folder.
   */
  workspaceRoot?: string;
  content: string;
  contentHash: string;
  /**
   * Native (Rust) FNV-1a content fingerprint of the on-disk file as of the last
   * open/save. Passed back as `expectedHash` when writing so an external edit is
   * detected instead of silently overwritten (Task 20).
   */
  fileContentHash?: string;
  /**
   * On-disk file mtime (ms since epoch) as of the last open/save. Passed back as
   * `expectedModifiedMs` when writing for external-change detection.
   */
  fileModifiedMs?: number;
  scrollProgress: number; // initial / restored 0 - 100
  scrollTop: number;      // initial / restored precise pixel position
}

export interface WorkspaceNode {
  name: string;
  path: string;
  relativePath: string;
  isDir: boolean;
  children?: WorkspaceNode[];
  size?: number;
}

export interface WorkspaceState {
  rootPath: string;
  rootName: string;
  nodes: WorkspaceNode[];
  totalFiles: number;
  truncated?: boolean;
  lastScannedAt: number;
  isWebSession?: boolean;
}
