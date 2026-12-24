import React, { useRef, useEffect, useLayoutEffect, useState, useCallback, useMemo, memo } from 'react';
import ReactMarkdown, { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeSlug from 'rehype-slug';
import {
  Upload,
  Sparkles,
  PlusCircle,
  FileText,
  ArrowDownToLine,
  ChevronDown,
  Clock,
  Trash2,
  Check,
  ListTree,
  Search,
  Lightbulb,
  Cpu,
  Code2,
  Languages,
  Wand2,
  CheckSquare,
  FolderTree,
  FolderOpen,
  Lock,
  Pencil,
  Save,
  Undo2,
  Download,
  Columns2,
  FileDiff,
  X,
  Info,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useI18n } from '../i18n/useI18n';
import { StorageService } from '../services/storageService';
import { Language, SelectionContext, PromptActionType } from '../types';
import { MarkdownPre, InlineCode, isSafeLinkHref } from './CodeBlock';
import { TableOfContents } from './TableOfContents';
import { DocumentSearch } from './DocumentSearch';
import { RemoteImageGate } from './RemoteImageGate';
import { isTauriApp, openExternal } from '../utils/tauriBridge';
import {
  extractSelectionContext,
  computeContentHash,
  buildDocumentId,
  slugifyHeading,
  extractTocFromMarkdown,
  clampFloatingToolbarX,
} from '../utils/contextExtractor';

function extractNodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

function renderActionIcon(iconName?: string) {
  switch (iconName) {
    case 'Sparkles':
      return <Sparkles className="w-3.5 h-3.5 text-fox-orange" />;
    case 'Lightbulb':
      return <Lightbulb className="w-3.5 h-3.5 text-amber-400" />;
    case 'Cpu':
      return <Cpu className="w-3.5 h-3.5 text-cyan-400" />;
    case 'Code2':
      return <Code2 className="w-3.5 h-3.5 text-emerald-400" />;
    case 'Languages':
      return <Languages className="w-3.5 h-3.5 text-blue-400" />;
    case 'FileText':
      return <FileText className="w-3.5 h-3.5 text-indigo-400" />;
    case 'CheckSquare':
      return <CheckSquare className="w-3.5 h-3.5 text-teal-400" />;
    case 'Wand2':
      return <Wand2 className="w-3.5 h-3.5 text-fuchsia-400" />;
    default:
      return <Sparkles className="w-3.5 h-3.5 text-fox-orange" />;
  }
}

interface RenderedMarkdownBodyProps {
  content: string;
  filePath?: string;
  workspaceRoot?: string;
  onAnchorNavigate: (anchorId: string) => void;
  trustedDomains?: string[];
  allowedUrls?: Set<string>;
  allowAllDocImages?: boolean;
  onAllowImage?: (url: string) => void;
  onTrustDomain?: (domain: string) => void;
  onAllowAllDocImages?: () => void;
}

/**
 * Memoized Markdown document renderer with KaTeX, Mermaid, Heading Slugs,
 * and Remote Image Privacy Gate (Image Beacon Protection).
 */
const RenderedMarkdownBody: React.FC<RenderedMarkdownBodyProps> = memo(
  ({
    content,
    filePath,
    workspaceRoot,
    onAnchorNavigate,
    trustedDomains,
    allowedUrls,
    allowAllDocImages,
    onAllowImage,
    onTrustDomain,
    onAllowAllDocImages,
  }) => {
    const markdownComponents: Components = React.useMemo(
      () => ({
        pre: MarkdownPre,
        code: InlineCode,
        img: ({ src, alt, ...props }) => (
          <RemoteImageGate
            src={src}
            alt={alt}
            filePath={filePath}
            workspaceRoot={workspaceRoot}
            trustedDomains={trustedDomains}
            allowedUrls={allowedUrls}
            allowAllDocImages={allowAllDocImages}
            onAllowImage={onAllowImage}
            onTrustDomain={onTrustDomain}
            onAllowAllDocImages={onAllowAllDocImages}
            {...props}
          />
        ),
        h1: ({ children }) => <h1 id={slugifyHeading(extractNodeText(children))}>{children}</h1>,
        h2: ({ children }) => <h2 id={slugifyHeading(extractNodeText(children))}>{children}</h2>,
        h3: ({ children }) => <h3 id={slugifyHeading(extractNodeText(children))}>{children}</h3>,
        h4: ({ children }) => <h4 id={slugifyHeading(extractNodeText(children))}>{children}</h4>,
        h5: ({ children }) => <h5 id={slugifyHeading(extractNodeText(children))}>{children}</h5>,
        h6: ({ children }) => <h6 id={slugifyHeading(extractNodeText(children))}>{children}</h6>,
        a: ({ href, children }) => {
          if (!isSafeLinkHref(href)) {
            return (
              <span className="text-neutral-500 dark:text-neutral-400 underline decoration-dotted">
                {children}
              </span>
            );
          }
          if (href && href.startsWith('#')) {
            return (
              <a
                href={href}
                onClick={(e) => {
                  e.preventDefault();
                  const rawId = decodeURIComponent(href.slice(1));
                  onAnchorNavigate(rawId);
                }}
              >
                {children}
              </a>
            );
          }
          return (
            <a
              href={href}
              onClick={(e) => {
                if (isTauriApp()) {
                  e.preventDefault();
                  openExternal(href || '');
                }
              }}
              target="_blank"
              rel="noopener noreferrer"
            >
              {children}
            </a>
          );
        },
      }),
      [
        filePath,
        workspaceRoot,
        onAnchorNavigate,
        trustedDomains,
        allowedUrls,
        allowAllDocImages,
        onAllowImage,
        onTrustDomain,
        onAllowAllDocImages,
      ]
    );

    return (
      <div className="max-w-3xl mx-auto markdown-body">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[rehypeSlug, rehypeKatex]}
          components={markdownComponents}
        >
          {content}
        </ReactMarkdown>
      </div>
    );
  }
);
RenderedMarkdownBody.displayName = 'RenderedMarkdownBody';

const DEFAULT_SAMPLE_CONTENT_ZH = `# 欢迎使用 Fox 🦊

Fox 是专为 **技术阅读、概念深剖与公式理解** 设计的 Markdown AI 伴读工具。

> “读到不懂的地方，选中它，即可获得有上下文的解释，同时保持阅读位置不变。”

---

## 一、数学公式解析演示 (KaTeX)

Fox 内置行内与独立块数学公式渲染，学术材料与算法论文无缝呈现：

- **行内公式**：质能方程为 $E = mc^2$，高斯正态分布常数项 $\\frac{1}{\\sigma \\sqrt{2\\pi}}$。
- **独立公式块**：欧拉恒等式与柯西不等式：

$$e^{i\\pi} + 1 = 0$$

$$\\left( \\sum_{k=1}^n a_k b_k \\right)^2 \\leq \\left( \\sum_{k=1}^n a_k^2 \\right) \\left( \\sum_{k=1}^n b_k^2 \\right)$$

---

## 二、架构流程图演示 (Mermaid)

代码块标注 \`mermaid\` 时，Fox 会按需自动编译为高清晰度矢量流程图，并支持一键切换查看源码：

\`\`\`mermaid
flowchart LR
    A["📖 原文阅读"] --> B["✨ 划选难点句子"]
    B --> C{"💡 选区伴读指令"}
    C -->|类比| D["通俗生动解释"]
    C -->|推导| E["底层原理分析"]
    C -->|评审| F["代码审查优化"]
    D & E & F --> G["📥 导出 Markdown 笔记"]
\`\`\`

---

## 三、代码高亮与行内标记

同时支持行内代码（如 \`AIService.streamChat()\`）与独立代码块高亮及一键复制：

\`\`\`typescript
// src/services/aiService.ts
export interface ChatCompletionChunk {
  id: string;
  choices: Array<{
    delta: { content?: string };
    finish_reason: string | null;
  }>;
}

export async function parseSSE(stream: ReadableStream<Uint8Array>) {
  console.log("Fox 流式伴读解析就绪 🦊");
}
\`\`\`

---

## 四、核心伴读特性速览

1. **多维伴读指令预设**：划选文字即可触发 \`[解释]\`、\`[类比]\`、\`[深度]\`、\`[评审]\` 四套智能指令；
2. **浮动大纲与正文搜索**：点击顶部导航栏右上角的 \`大纲\` 或快捷键 \`Cmd+F\`，即可快速检索全篇与章节跳跃；
3. **精准阅读位置恢复**：毫秒级记忆精确到像素的滚动位置，切换文档后切回瞬间恢复；
4. **AI 回答二次追问**：阅读左侧 AI 的解释时，划选不明白的词汇同样可一键发起深度追问！
`;

const DEFAULT_SAMPLE_CONTENT_EN = `# Welcome to Fox 🦊

Fox is a Markdown AI reading companion built for **technical reading, deep concept breakdowns, and formula comprehension**.

> “Whenever something is unclear, select it to get an explanation grounded in context — without losing your reading position.”

---

## 1. Math Rendering Demo (KaTeX)

Fox renders both inline and block math, so academic papers and algorithm notes look seamless:

- **Inline math**: mass–energy equivalence is $E = mc^2$, and the Gaussian normalization constant is $\\frac{1}{\\sigma \\sqrt{2\\pi}}$.
- **Block math**: Euler's identity and the Cauchy–Schwarz inequality:

$$e^{i\\pi} + 1 = 0$$

$$\\left( \\sum_{k=1}^n a_k b_k \\right)^2 \\leq \\left( \\sum_{k=1}^n a_k^2 \\right) \\left( \\sum_{k=1}^n b_k^2 \\right)$$

---

## 2. Diagram Demo (Mermaid)

When a code block is tagged \`mermaid\`, Fox compiles it into a crisp vector diagram on demand and lets you toggle the source with one click:

\`\`\`mermaid
flowchart LR
    A["📖 Read the document"] --> B["✨ Select a tricky passage"]
    B --> C{"💡 Reading actions"}
    C -->|Analogy| D["Plain-language explanation"]
    C -->|Reasoning| E["How it works underneath"]
    C -->|Review| F["Code review & refactor"]
    D & E & F --> G["📥 Export Markdown notes"]
\`\`\`

---

## 3. Code Highlighting & Inline Markup

Inline code (such as \`AIService.streamChat()\`) and fenced code blocks both get syntax highlighting and one-click copy:

\`\`\`typescript
// src/services/aiService.ts
export interface ChatCompletionChunk {
  id: string;
  choices: Array<{
    delta: { content?: string };
    finish_reason: string | null;
  }>;
}

export async function parseSSE(stream: ReadableStream<Uint8Array>) {
  console.log("Fox streaming parser ready 🦊");
}
\`\`\`

---

## 4. Core Features at a Glance

1. **Multi-dimensional reading actions**: select any text to trigger \`[Explain]\`, \`[Analogy]\`, \`[Deep Dive]\`, and \`[Review]\` presets;
2. **Floating outline & in-document search**: click \`Outline\` in the top bar or press \`Cmd+F\` to jump across sections or search the whole document;
3. **Precise reading-position restore**: pixel-accurate scroll positions are remembered and restored instantly when you switch documents;
4. **Follow-up on AI answers**: while reading an explanation, select any unfamiliar term to ask a deeper follow-up question!
`;

function getSampleContent(language: Language): string {
  return language === 'en' ? DEFAULT_SAMPLE_CONTENT_EN : DEFAULT_SAMPLE_CONTENT_ZH;
}

function getSampleDocName(language: Language): string {
  return language === 'en' ? 'Welcome to Fox.md' : '欢迎体验 Fox.md';
}

export const MarkdownReader: React.FC = () => {
  const { t, language } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const markdownBodyRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const scrollRafRef = useRef<number | null>(null);

  // Fine-grained Zustand subscriptions
  const activeDocId = useAppStore((s) => s.activeDocument?.id);
  const activeDocName = useAppStore((s) => s.activeDocument?.name);
  const activeDocFilePath = useAppStore((s) => s.activeDocument?.filePath);
  const activeDocWorkspaceRoot = useAppStore((s) => s.activeDocument?.workspaceRoot);
  const activeDocContent = useAppStore((s) => s.activeDocument?.content || '');
  const activeDocInitialScrollTop = useAppStore((s) => s.activeDocument?.scrollTop || 0);
  const readingProgress = useAppStore((s) => s.readingProgress);
  const recentDocs = useAppStore((s) => s.recentDocs);
  const highlightQuoteText = useAppStore((s) => s.highlightQuoteText);
  const highlightSignal = useAppStore((s) => s.highlightSignal);
  const reduceMotion = useAppStore((s) => s.reduceMotion);
  const isTocOpen = useAppStore((s) => s.isTocOpen);
  const setIsTocOpen = useAppStore((s) => s.setIsTocOpen);
  const workspace = useAppStore((s) => s.workspace);
  const isWorkspaceOpen = useAppStore((s) => s.isWorkspaceOpen);
  const setIsWorkspaceOpen = useAppStore((s) => s.setIsWorkspaceOpen);
  const openFileSignal = useAppStore((s) => s.openFileSignal);
  const triggerOpenFile = useAppStore((s) => s.triggerOpenFile);
  const openFolderSignal = useAppStore((s) => s.openFolderSignal);
  const triggerOpenFolder = useAppStore((s) => s.triggerOpenFolder);
  const loadWebWorkspaceFiles = useAppStore((s) => s.loadWebWorkspaceFiles);

  const setActiveDocument = useAppStore((s) => s.setActiveDocument);
  const openRecentDocument = useAppStore((s) => s.openRecentDocument);
  const removeRecentDocument = useAppStore((s) => s.removeRecentDocument);
  const setScrollPosition = useAppStore((s) => s.setScrollPosition);
  const setActiveQuote = useAppStore((s) => s.setActiveQuote);
  const executePromptAction = useAppStore((s) => s.executePromptAction);
  const sendQuestion = useAppStore((s) => s.sendQuestion);
  const triggerFocusInput = useAppStore((s) => s.triggerFocusInput);
  const isEditMode = useAppStore((s) => s.isEditMode);
  const editDraftContent = useAppStore((s) => s.editDraftContent);
  const isSavingEdit = useAppStore((s) => s.isSavingEdit);
  const editSaveNotice = useAppStore((s) => s.editSaveNotice);
  const lastPrePatchSnapshot = useAppStore((s) => s.lastPrePatchSnapshot);
  const pendingWriteConflict = useAppStore((s) => s.pendingWriteConflict);
  const resolveWriteConflictOverwrite = useAppStore((s) => s.resolveWriteConflictOverwrite);
  const resolveWriteConflictReload = useAppStore((s) => s.resolveWriteConflictReload);
  const resolveWriteConflictMerge = useAppStore((s) => s.resolveWriteConflictMerge);
  const dismissWriteConflict = useAppStore((s) => s.dismissWriteConflict);
  const setIsEditMode = useAppStore((s) => s.setIsEditMode);
  const setEditDraftContent = useAppStore((s) => s.setEditDraftContent);
  const clearEditSaveNotice = useAppStore((s) => s.clearEditSaveNotice);
  const saveDocumentContent = useAppStore((s) => s.saveDocumentContent);
  const undoLastPatch = useAppStore((s) => s.undoLastPatch);
  const dismissLastPatchBanner = useAppStore((s) => s.dismissLastPatchBanner);
  const trustedImageDomains = useAppStore((s) => s.trustedImageDomains);
  const trustImageDomain = useAppStore((s) => s.trustImageDomain);
  const promptActions = useAppStore((s) => s.promptActions);
  const visibleActions = useMemo(
    () => promptActions.filter((a) => a.enabled !== false),
    [promptActions]
  );

  // Per-document remote image allowance state (Image Beacon protection)
  const [allowedImageUrls, setAllowedImageUrls] = useState<Set<string>>(new Set());
  const [allowAllDocImages, setAllowAllDocImages] = useState<boolean>(false);

  useEffect(() => {
    setAllowedImageUrls(new Set());
    setAllowAllDocImages(false);
  }, [activeDocId]);

  const handleAllowImage = useCallback((url: string) => {
    setAllowedImageUrls((prev) => new Set([...prev, url]));
  }, []);

  const handleTrustDomain = useCallback(
    (domain: string) => {
      trustImageDomain(domain);
    },
    [trustImageDomain]
  );

  const handleAllowAllDocImages = useCallback(() => {
    setAllowAllDocImages(true);
  }, []);

  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isDocDropdownOpen, setIsDocDropdownOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSplitPreview, setIsSplitPreview] = useState(true);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const isDirty = isEditMode && editDraftContent !== activeDocContent;
  const canWriteToDisk = Boolean(isTauriApp() && activeDocFilePath);

  const handleToggleEditMode = useCallback(() => {
    if (isEditMode) {
      if (isDirty) {
        const confirmExit = window.confirm(t('当前有尚未保存的修改，确定退出编辑并放弃草稿吗？'));
        if (!confirmExit) return;
      }
      setIsEditMode(false);
    } else {
      setSelectionBox((prev) => ({ ...prev, visible: false }));
      setIsEditMode(true);
    }
  }, [isEditMode, isDirty, setIsEditMode]);

  const handleSaveEdit = useCallback(async () => {
    await saveDocumentContent(editDraftContent);
  }, [saveDocumentContent, editDraftContent]);

  const handleExportDraft = useCallback(() => {
    const contentToExport = isEditMode ? editDraftContent : activeDocContent;
    if (!contentToExport) return;
    const blob = new Blob([contentToExport], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeDocName || 'document.md';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [isEditMode, editDraftContent, activeDocContent, activeDocName]);

  // Extract TOC items from active content
  const tocItems = useMemo(
    () => extractTocFromMarkdown(activeDocContent),
    [activeDocContent]
  );

  const selectionToolbarRef = useRef<HTMLDivElement>(null);
  const [selectionBox, setSelectionBox] = useState<{
    visible: boolean;
    x: number;
    y: number;
    context: SelectionContext | null;
  }>({ visible: false, x: 0, y: 0, context: null });

  // Listen for global open file trigger (e.g. Cmd+O in Web mode)
  useEffect(() => {
    if (openFileSignal > 0 && !isTauriApp()) {
      fileInputRef.current?.click();
    }
  }, [openFileSignal]);

  // Listen for global open folder trigger (e.g. Cmd+Shift+O in Web mode)
  useEffect(() => {
    if (openFolderSignal > 0 && !isTauriApp()) {
      folderInputRef.current?.click();
    }
  }, [openFolderSignal]);

  // Handle file loading with collision-free ID, filePath and contentHash
  const processFile = useCallback(
    (file: File) => {
      if (!file.name.endsWith('.md') && !file.name.endsWith('.markdown')) {
        alert(t('请载入 .md 或 .markdown 格式的文件'));
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        const content = (e.target?.result as string) || '';
        const contentHash = computeContentHash(content);
        const docId = buildDocumentId(file.name, content);
        const filePath = (file as any).path ? String((file as any).path) : undefined;
        setActiveDocument({
          id: docId,
          name: file.name,
          filePath,
          content,
          contentHash,
          scrollProgress: 0,
          scrollTop: 0,
        });
      };
      reader.readAsText(file);
    },
    [setActiveDocument]
  );

  // In-document #anchor smooth navigation
  const handleAnchorNavigate = useCallback(
    (rawAnchor: string) => {
      if (!containerRef.current) return;
      const slug = slugifyHeading(rawAnchor);
      const target =
        containerRef.current.querySelector(`#${CSS.escape(rawAnchor)}`) ||
        (slug ? containerRef.current.querySelector(`#${CSS.escape(slug)}`) : null);
      if (target instanceof HTMLElement) {
        target.scrollIntoView({
          behavior: reduceMotion ? ('instant' as ScrollBehavior) : 'smooth',
          block: 'start',
        });
        setActiveHeadingId(target.id);
      }
    },
    [reduceMotion]
  );

  // Drag and Drop listeners
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      processFile(files[0]);
    }
  };

  // rAF-throttled scroll listener with active heading tracking
  const handleScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (!containerRef.current) return;
      const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
      if (scrollHeight <= clientHeight) {
        setScrollPosition(0, scrollTop);
        return;
      }
      const progress = Math.min(
        100,
        Math.max(0, (scrollTop / (scrollHeight - clientHeight)) * 100)
      );
      setScrollPosition(progress, scrollTop);

      // Track currently active heading for TOC
      const headings = Array.from(
        containerRef.current.querySelectorAll<HTMLElement>(
          '.markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4'
        )
      );
      if (headings.length > 0) {
        let currentActive: HTMLElement = headings[0];
        for (const h of headings) {
          const rect = h.getBoundingClientRect();
          if (rect.top <= 140) {
            currentActive = h;
          } else {
            break;
          }
        }
        if (currentActive && currentActive.id) {
          setActiveHeadingId(currentActive.id);
        }
      }
    });
  }, [setScrollPosition]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  // Keyboard shortcut listener (Cmd+F / Ctrl+F for Search)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Restore exact reading scroll position when switching documents
  useEffect(() => {
    if (!containerRef.current || !activeDocId) return;
    const timer = setTimeout(() => {
      if (containerRef.current) {
        containerRef.current.scrollTo({
          top: activeDocInitialScrollTop || 0,
          behavior: 'instant' as ScrollBehavior,
        });
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [activeDocId, activeDocInitialScrollTop]);

  // Reverse locator: scroll to quote and pulse highlight
  useEffect(() => {
    if (!highlightQuoteText || !containerRef.current) return;

    const container = containerRef.current;
    const cleanSearch = highlightQuoteText.trim().slice(0, 80).toLowerCase();

    container.querySelectorAll('.fox-quote-highlight').forEach((el) => {
      el.classList.remove('fox-quote-highlight');
    });

    const allElements = Array.from(
      container.querySelectorAll(
        '.markdown-body p, .markdown-body li, .markdown-body blockquote, .markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body pre, .markdown-body td'
      )
    );

    let matchEl: HTMLElement | null = null;
    for (const el of allElements) {
      const text = el.textContent?.toLowerCase() || '';
      if (text.includes(cleanSearch)) {
        matchEl = el as HTMLElement;
        break;
      }
    }

    if (matchEl) {
      matchEl.scrollIntoView({
        behavior: reduceMotion ? ('instant' as ScrollBehavior) : 'smooth',
        block: 'center',
      });
      matchEl.classList.add('fox-quote-highlight');

      const removeTimer = setTimeout(
        () => {
          matchEl?.classList.remove('fox-quote-highlight');
        },
        reduceMotion ? 1200 : 2500
      );

      return () => clearTimeout(removeTimer);
    }
  }, [highlightSignal, highlightQuoteText, reduceMotion]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsDocDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Scoped selection detection strictly inside the Markdown reader body
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.selection-toolbar') || target?.closest('.search-toolbar')) return;

      const readerEl = markdownBodyRef.current;
      if (!readerEl) return;

      const extracted = extractSelectionContext(readerEl);
      if (!extracted || extracted.text.length < 2) {
        setSelectionBox((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();

      const clampedX = clampFloatingToolbarX(
        rect.left + rect.width / 2,
        420,
        window.innerWidth
      );

      const placeBelow = rect.top < 70;
      const posY = placeBelow ? rect.bottom + 12 : rect.top - 50;

      setSelectionBox({
        visible: true,
        x: clampedX,
        y: Math.max(10, posY),
        context: extracted,
      });
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.selection-toolbar') || target.closest('.doc-dropdown')) return;
      setSelectionBox((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    };

    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, []);

  // Re-clamp toolbar horizontally after measuring actual rendered width (supports custom prompt buttons)
  useLayoutEffect(() => {
    if (!selectionBox.visible || !selectionToolbarRef.current) return;
    const width = selectionToolbarRef.current.offsetWidth;
    if (width <= 0) return;
    const clampedX = clampFloatingToolbarX(selectionBox.x, width, window.innerWidth);
    if (Math.abs(clampedX - selectionBox.x) > 1) {
      setSelectionBox((prev) => (prev.visible ? { ...prev, x: clampedX } : prev));
    }
  }, [selectionBox.visible, selectionBox.x, visibleActions.length]);

  // Preset action triggers
  const handleTriggerAction = (action: PromptActionType) => {
    if (!selectionBox.context) return;
    const quote = selectionBox.context;
    setSelectionBox((prev) => ({ ...prev, visible: false }));
    window.getSelection()?.removeAllRanges();
    void executePromptAction(quote, action);
  };

  // Action: Ask AI for a structured Markdown rewrite suggestion (for Diff & Patch)
  const handleSuggestEdit = () => {
    if (!selectionBox.context) return;
    const quote = selectionBox.context;
    setSelectionBox((prev) => ({ ...prev, visible: false }));
    window.getSelection()?.removeAllRanges();
    void sendQuestion(
      t(
        '请针对选中的原文提出优化建议，并在回答中使用 ```markdown 代码块给出可直接替换原文的完整修改版本，随后简要说明改动要点。'
      ),
      { quoteOverride: quote }
    );
  };

  // Action: Add quote to question input
  const handleAddToQuestion = () => {
    if (!selectionBox.context) return;
    const quote = selectionBox.context;
    setActiveQuote(quote);
    setSelectionBox((prev) => ({ ...prev, visible: false }));
    window.getSelection()?.removeAllRanges();
    triggerFocusInput();
  };

  // Load default welcome document on first launch
  useEffect(() => {
    if (!activeDocId) {
      const sampleContent = getSampleContent(language);
      setActiveDocument({
        id: 'sample_readme',
        name: getSampleDocName(language),
        content: sampleContent,
        contentHash: computeContentHash(sampleContent),
        scrollProgress: 0,
        scrollTop: 0,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocId, setActiveDocument]);

  // Keep the built-in welcome document in sync with the interface language.
  // Only swaps untouched sample content so user edits are never overwritten.
  useEffect(() => {
    if (activeDocId !== 'sample_readme') return;
    const state = useAppStore.getState();
    const doc = state.activeDocument;
    if (!doc || doc.id !== 'sample_readme') return;
    if (doc.content !== DEFAULT_SAMPLE_CONTENT_ZH && doc.content !== DEFAULT_SAMPLE_CONTENT_EN) {
      return;
    }
    if (state.isEditMode && state.editDraftContent !== doc.content) return;

    const nextContent = getSampleContent(language);
    const nextName = getSampleDocName(language);
    if (doc.content === nextContent && doc.name === nextName) return;
    const contentHash = computeContentHash(nextContent);

    useAppStore.setState({
      activeDocument: { ...doc, name: nextName, content: nextContent, contentHash },
      ...(state.isEditMode ? { editDraftContent: nextContent } : {}),
    });

    if (state.recentDocs.some((d) => d.id === 'sample_readme')) {
      StorageService.saveRecentDoc(
        {
          id: 'sample_readme',
          name: nextName,
          contentHash,
          lastOpenedAt: Date.now(),
          scrollProgress: state.readingProgress,
          scrollTop: state.readingScrollTop,
          contentPreview: nextContent.slice(0, 100),
        },
        nextContent
      );
      useAppStore.setState({ recentDocs: StorageService.getRecentDocs() });
    }
  }, [language, activeDocId]);

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex flex-col w-full min-w-0 h-full bg-white dark:bg-[#141416] select-text transition-colors duration-150"
    >
      {/* Drag & Drop Visual Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-0 z-50 bg-white/95 dark:bg-[#18181A]/95 backdrop-blur-sm flex flex-col items-center justify-center border-2 border-dashed border-fox-orange m-3 rounded-2xl select-none fox-pop-in">
          <div className="p-4 bg-orange-50 dark:bg-orange-950/40 rounded-2xl text-fox-darkOrange mb-3 shadow-sm animate-bounce">
            <ArrowDownToLine className="w-10 h-10" />
          </div>
          <h3 className="text-base font-semibold text-neutral-800 dark:text-neutral-100 mb-1">
            {t('释放鼠标即可载入文档')}
          </h3>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {t('支持标准 .md 或 .markdown 格式')}
          </p>
        </div>
      )}

      {/* Top Header */}
      <div
        data-tauri-drag-region="deep"
        className="fox-reader-header min-w-0 h-12 border-b border-neutral-200 dark:border-neutral-800 px-3 sm:px-6 flex items-center justify-between gap-2 bg-white/80 dark:bg-[#141416]/80 backdrop-blur-sm z-20 flex-shrink-0 select-none"
      >
        {/* Document Switcher Dropdown. The outer wrapper stays relative so the
            menu can escape; the inner wrapper clips only the header row itself. */}
        <div className="relative min-w-0 flex-1" ref={dropdownRef}>
          <div className="flex items-center gap-2 min-w-0 overflow-hidden">
          <FileText className="w-4 h-4 text-neutral-500 dark:text-neutral-400 flex-shrink-0" />

          <button
            type="button"
            onClick={() => setIsDocDropdownOpen(!isDocDropdownOpen)}
            className="group flex items-center gap-1.5 text-sm font-semibold text-neutral-800 dark:text-neutral-100 hover:text-fox-darkOrange dark:hover:text-fox-orange transition-colors min-w-[72px] max-w-[240px] truncate select-none text-left"
            title={t('点击切换最近打开的文档')}
          >
            <span className="truncate">{activeDocName || t('未打开文档')}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-neutral-400 group-hover:text-fox-darkOrange transition-transform flex-shrink-0 ${
                isDocDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <span className="fox-reader-read-badge hidden md:inline-flex text-xs text-neutral-400 dark:text-neutral-500 bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 rounded select-none flex-shrink-0 whitespace-nowrap">
            {activeDocId
              ? t('已读 {progress}%', { progress: Math.round(readingProgress || 0) })
              : t('只读')}
          </span>

          {/* Optional Read-Only Sandbox / Edit Mode Toggle */}
          {activeDocId && (
            <button
              type="button"
              onClick={handleToggleEditMode}
              className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors flex-shrink-0 whitespace-nowrap ${
                isEditMode
                  ? 'bg-orange-50 dark:bg-orange-950/50 text-fox-darkOrange dark:text-fox-orange border border-fox-orange/40'
                  : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 hover:bg-neutral-200/70 dark:hover:bg-neutral-700/70'
              }`}
              title={
                isEditMode
                  ? t('点击退出编辑并恢复只读沙箱')
                  : t('当前为默认只读沙箱模式，点击开启轻量编辑')
              }
            >
              {isEditMode ? (
                <>
                  <Pencil className="w-3 h-3" />
                  <span className="fox-reader-edit-label">
                    {isDirty ? t('编辑中*') : t('编辑中')}
                  </span>
                </>
              ) : (
                <>
                  <Lock className="w-3 h-3" />
                  <span className="fox-reader-edit-label">{t('只读')}</span>
                </>
              )}
            </button>
          )}
          </div>

          {/* Recent Docs Dropdown Menu */}
          {isDocDropdownOpen && (
            <div
              data-tauri-drag-region="false"
              className="doc-dropdown absolute left-0 top-10 w-72 bg-white dark:bg-[#1C1C20] rounded-xl shadow-xl border border-neutral-200 dark:border-neutral-700 py-2 z-50 fox-pop-in select-none"
            >
              <div className="px-3 py-1.5 text-[11px] font-semibold text-neutral-400 dark:text-neutral-500 flex items-center gap-1 border-b border-neutral-100 dark:border-neutral-800">
                <Clock className="w-3.5 h-3.5" />
                <span>{t('最近阅读的文档 ({count})', { count: recentDocs.length })}</span>
              </div>

              <div className="max-h-60 overflow-y-auto py-1">
                {recentDocs.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-neutral-400 dark:text-neutral-500">
                    {t('暂无历史文档')}
                  </div>
                ) : (
                  recentDocs.map((doc) => {
                    const isActive = doc.id === activeDocId;
                    return (
                      <div
                        key={doc.id}
                        className={`group/item px-3 py-2 flex items-center justify-between text-xs hover:bg-neutral-50 dark:hover:bg-neutral-800/60 cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-orange-50/70 dark:bg-orange-950/40 text-fox-darkOrange dark:text-fox-orange font-medium'
                            : 'text-neutral-700 dark:text-neutral-300'
                        }`}
                        onClick={() => {
                          openRecentDocument(doc.id);
                          setIsDocDropdownOpen(false);
                        }}
                      >
                        <div className="flex items-center gap-2 truncate pr-2">
                          {isActive ? (
                            <Check className="w-3.5 h-3.5 text-fox-orange flex-shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-neutral-400 flex-shrink-0" />
                          )}
                          <div className="truncate">
                            <div className="truncate text-xs">{doc.name}</div>
                            <div className="text-[10px] text-neutral-400 dark:text-neutral-500">
                              {t('进度 {progress}% · 像素 {pixels}px', {
                                progress: Math.round(doc.scrollProgress),
                                pixels: Math.round(doc.scrollTop),
                              })}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeRecentDocument(doc.id);
                          }}
                          title={t('从历史中移除')}
                          className="opacity-0 group-hover/item:opacity-100 p-1 text-neutral-400 hover:text-red-500 rounded transition-all"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Action Icons: Workspace + Search + TOC + Open Folder + Open File.
            May shrink; container queries drop text labels/count badges first. */}
        <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 select-none">
          {/* Workspace Sidebar Toggle */}
          <button
            type="button"
            onClick={() => setIsWorkspaceOpen(!isWorkspaceOpen)}
            className={`fox-reader-workspace-btn flex items-center gap-1.5 px-2 lg:px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap flex-shrink-0 ${
              isWorkspaceOpen
                ? 'bg-orange-50 dark:bg-orange-950/50 text-fox-darkOrange dark:text-fox-orange font-semibold'
                : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
            title={
              isWorkspaceOpen
                ? t('收起工作区侧边栏 (Cmd+Shift+E)')
                : t('展开工作区侧边栏 (Cmd+Shift+E)')
            }
          >
            <FolderTree className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 flex-shrink-0" />
            <span className="fox-reader-action-label hidden lg:inline">{t('工作区')}</span>
            {workspace && workspace.totalFiles > 0 && (
              <span className="fox-reader-count-badge text-[10px] bg-neutral-200 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300 px-1.5 py-0.2 rounded-full">
                {workspace.totalFiles}
              </span>
            )}
          </button>

          {/* In-Document Search Toggle */}
          <button
            type="button"
            onClick={() => setIsSearchOpen(!isSearchOpen)}
            className={`flex items-center gap-1 px-2 lg:px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap flex-shrink-0 ${
              isSearchOpen
                ? 'bg-orange-50 dark:bg-orange-950/50 text-fox-darkOrange dark:text-fox-orange font-semibold'
                : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
            title={t('查找正文 (Cmd+F / Ctrl+F)')}
          >
            <Search className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 flex-shrink-0" />
            <span className="fox-reader-action-label hidden lg:inline">{t('查找')}</span>
          </button>

          {/* Table of Contents Toggle */}
          <button
            type="button"
            onClick={() => setIsTocOpen(!isTocOpen)}
            className={`flex items-center gap-1.5 px-2 lg:px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap flex-shrink-0 ${
              isTocOpen
                ? 'bg-orange-50 dark:bg-orange-950/50 text-fox-darkOrange dark:text-fox-orange font-semibold'
                : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
            title={isTocOpen ? t('收起大纲 (Cmd+B / Cmd+T)') : t('展开大纲 (Cmd+B / Cmd+T)')}
          >
            <ListTree className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 flex-shrink-0" />
            <span className="fox-reader-action-label hidden md:inline">{t('大纲')}</span>
            {tocItems.length > 0 && (
              <span className="fox-reader-count-badge text-[10px] bg-neutral-200 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300 px-1.5 py-0.2 rounded-full">
                {tocItems.length}
              </span>
            )}
          </button>

          <input
            type="file"
            ref={folderInputRef}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void loadWebWorkspaceFiles(e.target.files);
              }
              e.target.value = '';
            }}
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            className="hidden"
          />
          <button
            type="button"
            onClick={triggerOpenFolder}
            title={t('打开本地文件夹作为工作区 (Cmd+Shift+O)')}
            className="flex items-center gap-1.5 px-2 lg:px-2.5 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-md transition-colors whitespace-nowrap flex-shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 flex-shrink-0" />
            <span className="fox-reader-action-label hidden xl:inline">{t('打开文件夹')}</span>
          </button>

          <input
            type="file"
            ref={fileInputRef}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) processFile(file);
              e.target.value = '';
            }}
            accept=".md,.markdown"
            className="hidden"
          />
          <button
            type="button"
            onClick={triggerOpenFile}
            title={t('打开本地 Markdown 文件 (Cmd+O)')}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-md transition-colors whitespace-nowrap flex-shrink-0"
          >
            <Upload className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 flex-shrink-0" />
            <span className="fox-reader-action-label hidden md:inline">{t('打开文件')}</span>
          </button>
        </div>
      </div>

      {/* Lightweight Edit Toolbar (when optional edit mode is enabled) */}
      {isEditMode && (
        <div className="px-4 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-orange-50/40 dark:bg-[#19191D] flex flex-wrap items-center justify-between gap-2 text-xs select-none flex-shrink-0">
          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                isDirty
                  ? 'text-fox-darkOrange dark:text-fox-orange'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isDirty ? 'bg-fox-orange animate-pulse' : 'bg-emerald-500'
                }`}
              />
              {isDirty ? t('有未保存修改') : t('内容已同步')}
            </span>
            <span className="text-[11px] text-neutral-400 dark:text-neutral-500 font-mono">
              {t('{lines} 行 · {chars} 字符', {
                lines: editDraftContent.split('\n').length,
                chars: editDraftContent.length,
              })}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsSplitPreview(!isSplitPreview)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                isSplitPreview
                  ? 'bg-orange-100/80 dark:bg-orange-950/60 text-fox-darkOrange dark:text-fox-orange'
                  : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800'
              }`}
              title={t('切换源码 / 双栏实时预览')}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>{t('双栏预览')}</span>
            </button>

            {isDirty && (
              <button
                type="button"
                onClick={() => setEditDraftContent(activeDocContent)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors"
                title={t('放弃未保存改动并恢复原内容')}
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>{t('还原')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportDraft}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors"
              title={t('导出当前内容为 .md 文件')}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('导出 .md')}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSaveEdit()}
              disabled={isSavingEdit || (!isDirty && !canWriteToDisk)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-md text-[11px] font-semibold text-white bg-fox-orange hover:bg-fox-darkOrange transition-colors disabled:opacity-50"
              title={canWriteToDisk ? t('保存并写回本地源文件 (Cmd+S)') : t('保存到当前会话 (Cmd+S)')}
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {isSavingEdit
                  ? t('保存中…')
                  : canWriteToDisk
                    ? t('写回源文件')
                    : t('保存更改')}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleEditMode}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 transition-colors"
            >
              {t('完成')}
            </button>
          </div>
        </div>
      )}

      {/* External-Modification Conflict Banner (Task 20): overwrite / reload / merge */}
      {pendingWriteConflict && pendingWriteConflict.docId === activeDocId && (
        <div
          role="alert"
          className="px-4 py-2 border-b border-amber-300/90 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/40 text-[11px] text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2 select-none flex-shrink-0"
        >
          <div className="flex items-start gap-2 min-w-0">
            <Info className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold">
                {t('检测到源文件已被外部程序修改，已停止写入以避免覆盖')}
              </div>
              <div className="text-amber-700 dark:text-amber-300/90">
                {t('请选择：覆盖（用当前编辑内容替换磁盘文件）· 重新载入（放弃本地修改，读取最新文件）· 合并（保留双方改动到草稿供检查）')}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              type="button"
              onClick={() => void resolveWriteConflictOverwrite()}
              disabled={isSavingEdit}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 transition-colors"
            >
              {t('覆盖')}
            </button>
            <button
              type="button"
              onClick={() => void resolveWriteConflictReload()}
              disabled={isSavingEdit}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-amber-900 dark:text-amber-100 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
            >
              {t('重新载入')}
            </button>
            <button
              type="button"
              onClick={() => resolveWriteConflictMerge()}
              disabled={isSavingEdit}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-amber-900 dark:text-amber-100 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
            >
              {t('合并')}
            </button>
            <button
              type="button"
              onClick={() => dismissWriteConflict()}
              className="p-0.5 text-amber-600/70 hover:text-amber-900 dark:hover:text-amber-100 rounded"
              title={t('关闭提示')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Save / Patch Notice Banner with One-Click Undo */}
      {(editSaveNotice || (lastPrePatchSnapshot && lastPrePatchSnapshot.docId === activeDocId)) && (
        <div className="px-4 py-1.5 border-b border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/30 text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2 select-none flex-shrink-0">
          <div className="flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
            <span>{t(editSaveNotice || '已应用 AI 修改建议到当前文档')}</span>
            {lastPrePatchSnapshot && lastPrePatchSnapshot.docId === activeDocId && (
              <button
                type="button"
                onClick={() => void undoLastPatch()}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-200 font-semibold transition-colors"
              >
                <Undo2 className="w-3 h-3" />
                <span>{t('撤销上次 Patch')}</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              clearEditSaveNotice();
              dismissLastPatchBanner();
            }}
            className="p-0.5 text-emerald-600/70 hover:text-emerald-900 dark:hover:text-emerald-100 rounded"
            title={t('关闭提示')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Body Area: Document/Editor on Left, optional TOC Drawer on Right */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* In-Document Search Bar */}
        {!isEditMode && (
          <DocumentSearch
            isOpen={isSearchOpen}
            onClose={() => setIsSearchOpen(false)}
            containerRef={containerRef}
          />
        )}

        {isEditMode ? (
          <div className="flex-1 flex overflow-hidden">
            <div className={`${isSplitPreview ? 'w-1/2 border-r border-neutral-200 dark:border-neutral-800' : 'w-full'} h-full flex flex-col bg-[#FAFAFA] dark:bg-[#111113]`}>
              <textarea
                value={editDraftContent}
                onChange={(e) => setEditDraftContent(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    void handleSaveEdit();
                  } else if (e.key === 'Tab') {
                    e.preventDefault();
                    const el = e.currentTarget;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const nextVal =
                      editDraftContent.slice(0, start) + '  ' + editDraftContent.slice(end);
                    setEditDraftContent(nextVal);
                    requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = start + 2;
                    });
                  }
                }}
                spellCheck={false}
                placeholder={t('在此轻量编辑 Markdown 原文… (Tab 缩进 · Cmd/Ctrl+S 保存)')}
                className="w-full h-full p-6 bg-transparent resize-none font-mono text-[13px] leading-6 text-neutral-800 dark:text-neutral-100 focus:outline-none select-text"
              />
            </div>

            {isSplitPreview && (
              <div className="w-1/2 h-full overflow-y-auto px-8 py-6 bg-white dark:bg-[#141416]">
                <RenderedMarkdownBody
                  content={editDraftContent}
                  filePath={activeDocFilePath}
                  workspaceRoot={activeDocWorkspaceRoot}
                  onAnchorNavigate={handleAnchorNavigate}
                  trustedDomains={trustedImageDomains}
                  allowedUrls={allowedImageUrls}
                  allowAllDocImages={allowAllDocImages}
                  onAllowImage={handleAllowImage}
                  onTrustDomain={handleTrustDomain}
                  onAllowAllDocImages={handleAllowAllDocImages}
                />
              </div>
            )}
          </div>
        ) : (
          /* Markdown Reader Body */
          <div
            ref={containerRef}
            onScroll={handleScroll}
            onWheel={() => {
              if (selectionBox.visible) {
                setSelectionBox((prev) => ({ ...prev, visible: false }));
              }
            }}
            className="flex-1 overflow-y-auto px-10 py-8"
          >
            <div ref={markdownBodyRef}>
              <RenderedMarkdownBody
                content={activeDocContent}
                filePath={activeDocFilePath}
                workspaceRoot={activeDocWorkspaceRoot}
                onAnchorNavigate={handleAnchorNavigate}
                trustedDomains={trustedImageDomains}
                allowedUrls={allowedImageUrls}
                allowAllDocImages={allowAllDocImages}
                onAllowImage={handleAllowImage}
                onTrustDomain={handleTrustDomain}
                onAllowAllDocImages={handleAllowAllDocImages}
              />
            </div>
          </div>
        )}

        {/* Collapsible / Slide-over Table of Contents Panel */}
        {isTocOpen && !isEditMode && (
          <TableOfContents
            items={tocItems}
            activeHeadingId={activeHeadingId}
            onNavigate={handleAnchorNavigate}
            onClose={() => setIsTocOpen(false)}
          />
        )}
      </div>

      {/* Floating Selection Toolbar with Multi-Action Presets */}
      {selectionBox.visible && selectionBox.context && (
        <div
          ref={selectionToolbarRef}
          className="selection-toolbar fixed z-50 -translate-x-1/2 select-none"
          style={{ left: `${selectionBox.x}px`, top: `${selectionBox.y}px` }}
        >
          <div className="flex items-center gap-1 w-max max-w-[calc(100vw-24px)] overflow-x-auto whitespace-nowrap bg-[#1F242D] text-white px-2 py-1.5 rounded-xl shadow-2xl border border-neutral-700 fox-pop-in">
            {visibleActions.map((action) => (
              <button
                key={action.id}
                type="button"
                onClick={() => handleTriggerAction(action.id)}
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium hover:bg-neutral-700/80 rounded-lg transition-colors text-neutral-200 hover:text-white whitespace-nowrap flex-shrink-0"
                title={t(action.prompt)}
              >
                {renderActionIcon(action.icon)}
                <span>{t(action.label)}</span>
              </button>
            ))}

            <div className="w-[1px] h-3.5 bg-neutral-600 mx-0.5 flex-shrink-0" />

            <button
              type="button"
              onClick={handleAddToQuestion}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium hover:bg-neutral-700/80 rounded-lg transition-colors text-neutral-300 hover:text-white whitespace-nowrap flex-shrink-0"
              title={t('作为引用填入提问框自拟问题')}
            >
              <PlusCircle className="w-3.5 h-3.5 text-neutral-400 flex-shrink-0" />
              <span>{t('加入提问')}</span>
            </button>

            <button
              type="button"
              onClick={handleSuggestEdit}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium hover:bg-neutral-700/80 rounded-lg transition-colors text-emerald-300 hover:text-emerald-200 whitespace-nowrap flex-shrink-0"
              title={t('让 AI 生成可差异对比并一键 Patch 回源文件的修改建议')}
            >
              <FileDiff className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
              <span>{t('修改建议')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
