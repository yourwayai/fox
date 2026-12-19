import React, { useState, useCallback, useEffect, useRef } from 'react';
import { BookOpen, MessageSquare } from 'lucide-react';
import { ChatPanel } from './components/ChatPanel';
import { MarkdownReader } from './components/MarkdownReader';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { SettingsModal } from './components/SettingsModal';
import { DomainConfirmModal } from './components/DomainConfirmModal';
import { DiffPatchModal } from './components/DiffPatchModal';
import { UpdatePrompt } from './components/UpdatePrompt';
import { useI18n } from './i18n/useI18n';
import { useAppStore } from './store/useAppStore';
import { isTauriApp, readMarkdownFileFromPath } from './utils/tauriBridge';
import { computeContentHash, buildDocumentId } from './utils/contextExtractor';

export const App: React.FC = () => {
  const { t } = useI18n();
  const splitRatio = useAppStore((s) => s.splitRatio);
  const setSplitRatio = useAppStore((s) => s.setSplitRatio);
  const setActiveDocument = useAppStore((s) => s.setActiveDocument);
  const triggerOpenFile = useAppStore((s) => s.triggerOpenFile);
  const triggerOpenFolder = useAppStore((s) => s.triggerOpenFolder);
  const setIsSettingsOpen = useAppStore((s) => s.setIsSettingsOpen);
  const setIsTocOpen = useAppStore((s) => s.setIsTocOpen);
  const setIsWorkspaceOpen = useAppStore((s) => s.setIsWorkspaceOpen);
  const triggerFocusInput = useAppStore((s) => s.triggerFocusInput);
  const [isDragging, setIsDragging] = useState(false);
  // Below the md breakpoint the split panes are replaced by a single active
  // pane + tab bar so neither column is squeezed to ~150px on phones.
  const [mobilePane, setMobilePane] = useState<'chat' | 'reader'>('reader');
  const mainPaneRef = useRef<HTMLDivElement>(null);

  // Global Keyboard Shortcuts (Cmd+O, Cmd+Shift+O, Cmd+Shift+E, Cmd+B/T, Cmd+,, Cmd+L, Esc)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const isMod = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      // Cmd / Ctrl + Shift + O -> Open local Workspace Folder
      if (isMod && e.shiftKey && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault();
        triggerOpenFolder();
        return;
      }

      // Cmd / Ctrl + O -> Open local Markdown file
      if (isMod && !e.shiftKey && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault();
        triggerOpenFile();
        return;
      }

      // Cmd / Ctrl + Shift + E -> Toggle Workspace Folder Sidebar
      if (isMod && e.shiftKey && (e.key === 'e' || e.key === 'E')) {
        e.preventDefault();
        const currentOpen = useAppStore.getState().isWorkspaceOpen;
        setIsWorkspaceOpen(!currentOpen);
        return;
      }

      // Cmd / Ctrl + , -> Settings & AI Providers
      if (isMod && e.key === ',') {
        e.preventDefault();
        setIsSettingsOpen(true);
        return;
      }

      // Cmd / Ctrl + B or Cmd / Ctrl + T -> Toggle Table of Contents (when not actively typing)
      if (isMod && !e.shiftKey && (e.key === 'b' || e.key === 'B' || e.key === 't' || e.key === 'T') && !isInput) {
        e.preventDefault();
        const currentToc = useAppStore.getState().isTocOpen;
        setIsTocOpen(!currentToc);
        return;
      }

      // Cmd / Ctrl + L -> Focus AI question input
      if (isMod && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault();
        triggerFocusInput();
        return;
      }

      // Escape -> Hierarchical layered dismiss
      if (e.key === 'Escape') {
        const state = useAppStore.getState();
        if (state.isSettingsOpen) {
          e.preventDefault();
          state.setIsSettingsOpen(false);
          return;
        }
        if (state.isPreviewOpen) {
          e.preventDefault();
          state.setIsPreviewOpen(false);
          return;
        }
        if (state.pendingDomainConfirm) {
          e.preventDefault();
          state.setPendingDomainConfirm(null);
          return;
        }
        if (state.pendingPatchModal) {
          e.preventDefault();
          state.closePatchModal();
          return;
        }
        if (state.isTocOpen) {
          e.preventDefault();
          state.setIsTocOpen(false);
          return;
        }
        if (state.activeQuote) {
          e.preventDefault();
          state.setActiveQuote(null);
          return;
        }
        if (isInput) {
          target.blur();
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [triggerOpenFile, triggerOpenFolder, setIsSettingsOpen, setIsTocOpen, setIsWorkspaceOpen, triggerFocusInput]);

  // Listen for native OS "open-file" events (CLI argument or Finder double click)
  useEffect(() => {
    if (!isTauriApp()) return;
    let unlistenFn: (() => void) | undefined;
    import('@tauri-apps/api/event').then(({ listen }) => {
      listen<string>('open-file', async (event) => {
        const filePath = event.payload;
        if (!filePath) return;
        const file = await readMarkdownFileFromPath(filePath);
        if (file) {
          const contentHash = computeContentHash(file.content);
          const docId = buildDocumentId(file.name, file.content);
          setActiveDocument(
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
        }
      }).then((unlisten) => {
        unlistenFn = unlisten;
      });
    });

    return () => {
      unlistenFn?.();
    };
  }, [setActiveDocument]);

  const handleMouseDown = useCallback(() => {
    setIsDragging(true);
  }, []);

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!isDragging) return;
      const rect = mainPaneRef.current?.getBoundingClientRect();
      const totalWidth = rect?.width || window.innerWidth;
      const offsetX = rect ? e.clientX - rect.left : e.clientX;
      const newRatio = offsetX / totalWidth;
      if (newRatio >= 0.25 && newRatio <= 0.6) {
        setSplitRatio(newRatio);
      }
    },
    [isDragging, setSplitRatio]
  );

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, handleMouseMove, handleMouseUp]);

  return (
    <div
      className={`flex flex-col w-screen h-screen overflow-hidden ${
        isTauriApp() ? 'fox-tauri-window' : ''
      } ${
        isDragging ? 'select-none cursor-col-resize' : ''
      }`}
    >
      <div className="flex flex-1 min-h-0">
        {/* Collapsible Left Workspace Folder Sidebar (desktop only — on phones
            it would eat most of the viewport; workspace shortcuts stay in the
            reader header on wider screens). */}
        <div className="hidden md:contents">
          <WorkspaceSidebar />
        </div>

        {/* Main Split Area: Left AI Chat + Right Markdown Reader */}
        <div ref={mainPaneRef} className="flex flex-1 min-h-0 min-w-0">
          {/* Left AI Conversation Panel */}
          <div
            data-fox-mobile-pane="chat"
            style={{ '--fox-chat-width': `${splitRatio * 100}%` } as React.CSSProperties}
            className={`${
              mobilePane === 'chat' ? 'flex' : 'hidden'
            } md:flex w-full md:w-[var(--fox-chat-width)] h-full flex-shrink-0`}
          >
            <ChatPanel />
          </div>

          {/* Draggable Divider (desktop only) */}
          <div
            onMouseDown={handleMouseDown}
            className="hidden md:block w-1.5 h-full bg-neutral-200 dark:bg-neutral-800 hover:bg-fox-orange/70 cursor-col-resize transition-colors flex-shrink-0 relative group"
          >
            <div className="absolute inset-y-0 -left-1 -right-1 z-20" />
          </div>

          {/* Right Markdown Reader Panel */}
          <div
            data-fox-mobile-pane="reader"
            className={`${
              mobilePane === 'reader' ? 'flex' : 'hidden'
            } md:flex flex-1 h-full min-w-0`}
          >
            <MarkdownReader />
          </div>
        </div>
      </div>

      {/* Mobile reading / conversation tab bar */}
      <nav
        aria-label={t('移动端视图切换')}
        className="md:hidden flex h-12 flex-shrink-0 border-t border-neutral-200 dark:border-neutral-800 bg-white/90 dark:bg-[#141416]/90 backdrop-blur-sm select-none"
      >
        <button
          type="button"
          aria-pressed={mobilePane === 'chat'}
          onClick={() => setMobilePane('chat')}
          className={`flex-1 flex items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
            mobilePane === 'chat'
              ? 'bg-orange-50/70 dark:bg-orange-950/30 text-fox-darkOrange dark:text-fox-orange'
              : 'text-neutral-500 dark:text-neutral-400'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          {t('对话')}
        </button>
        <button
          type="button"
          aria-pressed={mobilePane === 'reader'}
          onClick={() => setMobilePane('reader')}
          className={`flex-1 flex items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
            mobilePane === 'reader'
              ? 'bg-orange-50/70 dark:bg-orange-950/30 text-fox-darkOrange dark:text-fox-orange'
              : 'text-neutral-500 dark:text-neutral-400'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          {t('阅读')}
        </button>
      </nav>

      {/* Settings, privacy domain confirm, AI diff patch and auto-update prompts */}
      <SettingsModal />
      <DomainConfirmModal />
      <DiffPatchModal />
      <UpdatePrompt />
    </div>
  );
};

export default App;
