import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Folder,
  FolderOpen,
  FileText,
  ChevronRight,
  ChevronDown,
  Search,
  X,
  RefreshCw,
  FolderPlus,
  PanelLeftClose,
  FolderTree,
  ChevronsDownUp,
  ChevronsUpDown,
  AlertTriangle,
  FolderX,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useI18n } from '../i18n/useI18n';
import { WorkspaceNode } from '../types';
import {
  filterWorkspaceTree,
  collectWorkspaceFolderPaths,
  findAncestorDirsForPath,
} from '../utils/workspaceTree';
import { isTauriApp } from '../utils/tauriBridge';

interface WorkspaceTreeItemProps {
  node: WorkspaceNode;
  depth: number;
  expandedDirs: Set<string>;
  forceExpandAll: boolean;
  activeDocFilePath?: string;
  progressByPath: Map<string, number>;
  onToggleDir: (relativePath: string) => void;
  onSelectFile: (node: WorkspaceNode) => void;
}

const WorkspaceTreeItem: React.FC<WorkspaceTreeItemProps> = React.memo(
  ({
    node,
    depth,
    expandedDirs,
    forceExpandAll,
    activeDocFilePath,
    progressByPath,
    onToggleDir,
    onSelectFile,
  }) => {
    const paddingLeft = 8 + depth * 12;

    if (node.isDir) {
      const isExpanded = forceExpandAll || expandedDirs.has(node.relativePath);
      return (
        <div>
          <button
            type="button"
            onClick={() => onToggleDir(node.relativePath)}
            style={{ paddingLeft: `${paddingLeft}px` }}
            className="w-full flex items-center gap-1.5 pr-2 py-1.5 rounded-lg text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/60 dark:hover:bg-neutral-800/70 transition-colors text-left group"
            title={node.relativePath}
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-neutral-400 flex-shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-neutral-400 flex-shrink-0" />
            )}
            {isExpanded ? (
              <FolderOpen className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 text-amber-500/80 flex-shrink-0" />
            )}
            <span className="truncate font-medium flex-1">{node.name}</span>
          </button>

          {isExpanded && node.children && node.children.length > 0 && (
            <div className="space-y-0.5 mt-0.5">
              {node.children.map((child) => (
                <WorkspaceTreeItem
                  key={child.relativePath}
                  node={child}
                  depth={depth + 1}
                  expandedDirs={expandedDirs}
                  forceExpandAll={forceExpandAll}
                  activeDocFilePath={activeDocFilePath}
                  progressByPath={progressByPath}
                  onToggleDir={onToggleDir}
                  onSelectFile={onSelectFile}
                />
              ))}
            </div>
          )}
        </div>
      );
    }

    const isActive = Boolean(activeDocFilePath && activeDocFilePath === node.path);
    const savedProgress = progressByPath.get(node.path);

    return (
      <button
        type="button"
        onClick={() => onSelectFile(node)}
        style={{ paddingLeft: `${paddingLeft + 14}px` }}
        className={`w-full flex items-center gap-1.5 pr-2 py-1.5 rounded-lg text-xs transition-colors text-left group ${
          isActive
            ? 'bg-orange-50 dark:bg-orange-950/40 text-fox-darkOrange dark:text-fox-orange font-semibold border-l-2 border-fox-orange'
            : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/60 dark:hover:bg-neutral-800/70'
        }`}
        title={node.relativePath}
      >
        <FileText
          className={`w-3.5 h-3.5 flex-shrink-0 ${
            isActive
              ? 'text-fox-orange'
              : 'text-neutral-400 group-hover:text-neutral-600 dark:group-hover:text-neutral-200'
          }`}
        />
        <span className="truncate flex-1">{node.name}</span>
        {savedProgress !== undefined && savedProgress >= 1 && (
          <span
            className={`text-[10px] flex-shrink-0 tabular-nums ${
              isActive
                ? 'text-fox-darkOrange/80 dark:text-fox-orange/80'
                : 'text-neutral-400 dark:text-neutral-500'
            }`}
          >
            {Math.round(savedProgress)}%
          </span>
        )}
      </button>
    );
  }
);
WorkspaceTreeItem.displayName = 'WorkspaceTreeItem';

export const WorkspaceSidebar: React.FC = () => {
  const { t } = useI18n();
  const workspace = useAppStore((s) => s.workspace);
  const isWorkspaceOpen = useAppStore((s) => s.isWorkspaceOpen);
  const isWorkspaceLoading = useAppStore((s) => s.isWorkspaceLoading);
  const workspaceError = useAppStore((s) => s.workspaceError);
  const activeDocFilePath = useAppStore((s) => s.activeDocument?.filePath);
  const recentDocs = useAppStore((s) => s.recentDocs);

  const setIsWorkspaceOpen = useAppStore((s) => s.setIsWorkspaceOpen);
  const triggerOpenFolder = useAppStore((s) => s.triggerOpenFolder);
  const refreshWorkspace = useAppStore((s) => s.refreshWorkspace);
  const closeWorkspace = useAppStore((s) => s.closeWorkspace);
  const openWorkspaceFile = useAppStore((s) => s.openWorkspaceFile);

  const [searchQuery, setSearchQuery] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());

  // Build lookup map of saved reading progress by filePath
  const progressByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const doc of recentDocs) {
      if (doc.filePath) {
        map.set(doc.filePath, doc.scrollProgress);
      }
    }
    return map;
  }, [recentDocs]);

  // Reset search & auto-expand first level folders when switching workspace root
  useEffect(() => {
    setSearchQuery('');
    if (!workspace) {
      setExpandedDirs(new Set());
      return;
    }
    const topLevelDirs = workspace.nodes
      .filter((n) => n.isDir)
      .slice(0, 8)
      .map((n) => n.relativePath);
    setExpandedDirs(new Set(topLevelDirs));
  }, [workspace?.rootPath]);

  // Auto-expand ancestor folders for the currently active document
  useEffect(() => {
    if (!workspace || !activeDocFilePath) return;
    const ancestors = findAncestorDirsForPath(workspace.nodes, activeDocFilePath);
    if (ancestors.length > 0) {
      setExpandedDirs((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const dir of ancestors) {
          if (!next.has(dir)) {
            next.add(dir);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [workspace, activeDocFilePath]);

  const filteredNodes = useMemo(() => {
    if (!workspace) return [];
    return filterWorkspaceTree(workspace.nodes, searchQuery);
  }, [workspace, searchQuery]);

  const allFolderPaths = useMemo(() => {
    if (!workspace) return [];
    return collectWorkspaceFolderPaths(workspace.nodes);
  }, [workspace]);

  const isAllExpanded =
    allFolderPaths.length > 0 && allFolderPaths.every((p) => expandedDirs.has(p));

  const handleToggleDir = useCallback((relativePath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(relativePath)) {
        next.delete(relativePath);
      } else {
        next.add(relativePath);
      }
      return next;
    });
  }, []);

  const handleToggleExpandAll = useCallback(() => {
    if (isAllExpanded) {
      setExpandedDirs(new Set());
    } else {
      setExpandedDirs(new Set(allFolderPaths));
    }
  }, [isAllExpanded, allFolderPaths]);

  const handleSelectFile = useCallback(
    (node: WorkspaceNode) => {
      void openWorkspaceFile(node);
    },
    [openWorkspaceFile]
  );

  if (!isWorkspaceOpen) return null;

  return (
    <aside className="w-64 h-full flex-shrink-0 flex flex-col bg-[#F5F5F3] dark:bg-[#131316] border-r border-neutral-200 dark:border-neutral-800 select-none transition-colors duration-150">
      {/* Top Bar (with macOS traffic-light safe offset in Tauri Overlay titlebar) */}
      <div
        data-tauri-drag-region="deep"
        className={`h-12 ${
          isTauriApp() ? 'pl-20 pr-2' : 'px-3'
        } border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between flex-shrink-0 bg-white/60 dark:bg-[#131316]/80 backdrop-blur-sm`}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-200 truncate">
          {!isTauriApp() && <FolderTree className="w-3.5 h-3.5 text-fox-orange flex-shrink-0" />}
          <span className="truncate">{t('工作区')}</span>
        </div>

        <div className="flex items-center gap-0.5 flex-shrink-0">
          {workspace && (
            <button
              type="button"
              onClick={() => void refreshWorkspace()}
              disabled={isWorkspaceLoading}
              className="p-1.5 text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-100 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 rounded-md transition-colors disabled:opacity-50"
              title={
                workspace.isWebSession
                  ? t('重新选择文件夹')
                  : t('重新扫描目录')
              }
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isWorkspaceLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={triggerOpenFolder}
            className="p-1.5 text-neutral-500 hover:text-fox-darkOrange dark:text-neutral-400 dark:hover:text-fox-orange hover:bg-neutral-200/70 dark:hover:bg-neutral-800 rounded-md transition-colors"
              title={t('打开/切换文件夹 (Cmd+Shift+O)')}
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          {workspace && (
            <button
              type="button"
              onClick={closeWorkspace}
              className="p-1.5 text-neutral-400 hover:text-red-500 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 rounded-md transition-colors"
              title={t('关闭当前工作区')}
            >
              <FolderX className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsWorkspaceOpen(false)}
            className="p-1.5 text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-100 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 rounded-md transition-colors"
              title={t('收起工作区侧边栏 (Cmd+Shift+E)')}
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Empty State when no workspace folder is selected yet */}
      {!workspace ? (
        <div className="flex-1 flex flex-col items-center justify-center p-5 text-center">
          <div className="w-11 h-11 rounded-2xl bg-orange-50 dark:bg-orange-950/40 text-fox-orange flex items-center justify-center mb-3 shadow-sm border border-orange-100 dark:border-orange-900/40">
            <FolderTree className="w-5 h-5" />
          </div>
          <h3 className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 mb-1.5">
            {t('打开本地知识库文件夹')}
          </h3>
          <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400 mb-4">
            {t('自动递归索引目录内的 Markdown 文档，一键切换阅读并保持各篇独立伴读会话。')}
          </p>
          <button
            type="button"
            onClick={triggerOpenFolder}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-fox-orange hover:bg-fox-darkOrange rounded-lg shadow-sm transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{t('选择文件夹')}</span>
          </button>
        </div>
      ) : (
        <>
          {/* Folder Identity Header & Expand/Collapse Toggle */}
          <div className="px-3 py-2 border-b border-neutral-200/80 dark:border-neutral-800/80 flex items-center justify-between gap-2 bg-white/40 dark:bg-neutral-900/30">
            <div className="flex items-center gap-1.5 min-w-0" title={workspace.rootPath}>
              <FolderOpen className="w-3.5 h-3.5 text-fox-orange flex-shrink-0" />
              <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 truncate">
                {workspace.rootName}
              </span>
            </div>

            <div className="flex items-center gap-1 flex-shrink-0">
              <span className="text-[10px] text-neutral-500 dark:text-neutral-400 bg-neutral-200/70 dark:bg-neutral-800 px-1.5 py-0.5 rounded-full tabular-nums">
                {workspace.totalFiles}
              </span>
              {allFolderPaths.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleExpandAll}
                  className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 rounded hover:bg-neutral-200/60 dark:hover:bg-neutral-800 transition-colors"
              title={isAllExpanded ? t('全部折叠') : t('全部展开')}
                >
                  {isAllExpanded ? (
                    <ChevronsDownUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronsUpDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Search Filter Bar */}
          {workspace.totalFiles > 0 && (
            <div className="p-2 border-b border-neutral-200/70 dark:border-neutral-800/70">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 absolute left-2.5 text-neutral-400 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('过滤 Markdown 文件…')}
                  className="w-full pl-8 pr-6 py-1 text-xs bg-white dark:bg-neutral-800/70 text-neutral-800 dark:text-neutral-200 rounded-lg border border-neutral-200/80 dark:border-neutral-700/60 focus:ring-1 focus:ring-fox-orange focus:border-fox-orange focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 p-0.5"
              title={t('清空过滤')}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Error Notice */}
          {workspaceError && (
            <div className="mx-2 mt-2 p-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-[11px] text-red-600 dark:text-red-400 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span className="leading-snug">{workspaceError}</span>
            </div>
          )}

          {/* File Tree List */}
          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {filteredNodes.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-neutral-400 dark:text-neutral-500">
                {searchQuery
                ? t('没有匹配的 Markdown 文件')
                : t('该文件夹下暂未找到 .md / .markdown 文件')}
              </div>
            ) : (
              filteredNodes.map((node) => (
                <WorkspaceTreeItem
                  key={node.relativePath}
                  node={node}
                  depth={0}
                  expandedDirs={expandedDirs}
                  forceExpandAll={Boolean(searchQuery.trim())}
                  activeDocFilePath={activeDocFilePath}
                  progressByPath={progressByPath}
                  onToggleDir={handleToggleDir}
                  onSelectFile={handleSelectFile}
                />
              ))
            )}
          </div>

          {/* Truncated Scan Warning */}
          {workspace.truncated && (
            <div className="px-3 py-1.5 bg-amber-50/90 dark:bg-amber-950/30 border-t border-amber-200/70 dark:border-amber-900/50 text-[10px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3 h-3 flex-shrink-0" />
            <span>{t('已达单次索引上限 (5000 文件)')}</span>
            </div>
          )}
        </>
      )}
    </aside>
  );
};
