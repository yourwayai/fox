import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  FileDiff,
  Check,
  AlertTriangle,
  ShieldCheck,
  Columns2,
  AlignJustify,
  Pencil,
  RotateCcw,
  FileEdit,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import {
  locatePatchTarget,
  extractSuggestedReplacement,
  computeLineDiff,
  applyPatchToDocument,
} from '../utils/markdownPatch';
import { isTauriApp } from '../utils/tauriBridge';
import { useI18n } from '../i18n/useI18n';

export const DiffPatchModal: React.FC = () => {
  const { t } = useI18n();
  const pendingPatchModal = useAppStore((s) => s.pendingPatchModal);
  const activeDocument = useAppStore((s) => s.activeDocument);
  const closePatchModal = useAppStore((s) => s.closePatchModal);
  const saveDocumentContent = useAppStore((s) => s.saveDocumentContent);
  const setIsEditMode = useAppStore((s) => s.setIsEditMode);
  const setEditDraftContent = useAppStore((s) => s.setEditDraftContent);

  const docContent = activeDocument?.content || '';

  const targetSpan = useMemo(() => {
    if (!pendingPatchModal?.quoteText || !docContent) return null;
    return locatePatchTarget(docContent, pendingPatchModal.quoteText);
  }, [pendingPatchModal?.quoteText, docContent]);

  const extracted = useMemo(() => {
    if (!pendingPatchModal?.assistantContent) {
      return { suggestedText: '', source: 'full_reply' as const };
    }
    return extractSuggestedReplacement(pendingPatchModal.assistantContent);
  }, [pendingPatchModal?.assistantContent]);

  const [patchScope, setPatchScope] = useState<'matched' | 'full_doc'>('matched');
  const [proposedText, setProposedText] = useState('');
  const [viewMode, setViewMode] = useState<'unified' | 'split'>('unified');
  const [isEditingProposed, setIsEditingProposed] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingPatchModal) return;
    setPatchScope(targetSpan ? 'matched' : 'full_doc');
    setProposedText(extracted.suggestedText);
    setIsEditingProposed(false);
    setErrorMsg(null);
  }, [pendingPatchModal, targetSpan, extracted.suggestedText]);

  const originalSegment = useMemo(() => {
    if (patchScope === 'matched' && targetSpan) {
      return targetSpan.matchedText;
    }
    return docContent;
  }, [patchScope, targetSpan, docContent]);

  const diffResult = useMemo(
    () => computeLineDiff(originalSegment, proposedText),
    [originalSegment, proposedText]
  );

  if (!pendingPatchModal || !activeDocument) return null;

  const canWriteToDisk = Boolean(isTauriApp() && activeDocument.filePath);
  const effectiveSpan = patchScope === 'matched' ? targetSpan : null;
  const nextFullContent = applyPatchToDocument(docContent, effectiveSpan, proposedText);
  const hasChanges = nextFullContent !== docContent;

  const handleApplyToDraft = () => {
    setIsEditMode(true);
    setEditDraftContent(nextFullContent);
    closePatchModal();
  };

  const handleConfirmPatch = async () => {
    if (!hasChanges) {
      closePatchModal();
      return;
    }
    setIsApplying(true);
    setErrorMsg(null);
    const res = await saveDocumentContent(nextFullContent, { fromPatch: true });
    setIsApplying(false);
    if (!res.ok) {
      // If the save was refused because the file changed on disk, close this
      // modal so the conflict banner (overwrite / reload / merge) is visible.
      if (useAppStore.getState().pendingWriteConflict) {
        closePatchModal();
        return;
      }
      setErrorMsg(res.message);
      return;
    }
    closePatchModal();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 select-none">
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-white dark:bg-[#18181B] rounded-2xl shadow-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden fox-pop-in">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between bg-neutral-50/70 dark:bg-[#141416]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/50 text-fox-orange flex items-center justify-center flex-shrink-0">
              <FileDiff className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">
                {t('AI 修改建议差异确认 · {name}', { name: activeDocument.name })}
              </h2>
              <div className="flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                {targetSpan && patchScope === 'matched' ? (
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                    {t('已匹配原文第 {start}–{end} 行', {
                      start: targetSpan.startLine,
                      end: targetSpan.endLine,
                    })}
                  </span>
                ) : (
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    {pendingPatchModal.quoteText
                      ? t('未自动匹配选区，当前为全文替换模式')
                      : t('无选区上下文，当前为全文对比模式')}
                  </span>
                )}
                <span>·</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-mono">
                  +{diffResult.addedCount}
                </span>
                <span className="text-red-500 dark:text-red-400 font-mono">
                  -{diffResult.removedCount}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={closePatchModal}
            className="p-1.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 rounded-lg transition-colors"
            title={t('关闭 (Esc)')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls Bar */}
        <div className="px-5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#18181B] text-xs">
          <div className="flex items-center gap-2">
            {targetSpan && (
              <div className="inline-flex rounded-lg bg-neutral-100 dark:bg-neutral-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setPatchScope('matched')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    patchScope === 'matched'
                      ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white shadow-sm'
                      : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  {t('仅替换匹配段落 (L{start}–L{end})', {
                    start: targetSpan.startLine,
                    end: targetSpan.endLine,
                  })}
                </button>
                <button
                  type="button"
                  onClick={() => setPatchScope('full_doc')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    patchScope === 'full_doc'
                      ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white shadow-sm'
                      : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  {t('替换全文')}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsEditingProposed(!isEditingProposed)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                isEditingProposed
                  ? 'bg-orange-50 dark:bg-orange-950/40 border-fox-orange/50 text-fox-darkOrange dark:text-fox-orange'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Pencil className="w-3 h-3" />
              <span>{isEditingProposed ? t('收起微调') : t('微调建议内容')}</span>
            </button>

            {proposedText !== extracted.suggestedText && (
              <button
                type="button"
                onClick={() => setProposedText(extracted.suggestedText)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                title={t('还原为 AI 原始提取内容')}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('还原建议')}</span>
              </button>
            )}
          </div>

          {/* Diff View Mode */}
          <div className="inline-flex rounded-lg bg-neutral-100 dark:bg-neutral-800 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('unified')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                viewMode === 'unified'
                  ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <AlignJustify className="w-3 h-3" />
              <span>{t('合并视图')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                viewMode === 'split'
                  ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              <span>{t('双栏对照')}</span>
            </button>
          </div>
        </div>

        {/* Optional Editable Proposed Replacement Box */}
        {isEditingProposed && (
          <div className="px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#131316]">
            <div className="flex items-center justify-between mb-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              <span>
                {t('微调待写入内容（当前来源：{source}）', {
                  source:
                    extracted.source === 'code_block'
                      ? t('AI Markdown 代码块')
                      : t('AI 回复正文'),
                })}
              </span>
              <span className="font-mono">{t('{count} 字符', { count: proposedText.length })}</span>
            </div>
            <textarea
              value={proposedText}
              onChange={(e) => setProposedText(e.target.value)}
              rows={6}
              className="w-full p-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1E] text-xs font-mono text-neutral-800 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-fox-orange select-text"
            />
          </div>
        )}

        {/* Diff Body */}
        <div className="flex-1 overflow-auto bg-[#FAFAFA] dark:bg-[#111113] font-mono text-xs select-text">
          {!hasChanges ? (
            <div className="p-10 text-center text-neutral-400 dark:text-neutral-500">
              {t('目标区间与建议内容完全一致，暂无可应用差异。')}
            </div>
          ) : viewMode === 'unified' ? (
            <div className="divide-y divide-neutral-200/40 dark:divide-neutral-800/40">
              {diffResult.lines.map((line, idx) => {
                const bgClass =
                  line.type === 'added'
                    ? 'bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                    : line.type === 'removed'
                      ? 'bg-red-500/10 dark:bg-red-500/15 text-red-900 dark:text-red-200'
                      : 'text-neutral-600 dark:text-neutral-400';
                const marker =
                  line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' ';
                const markerColor =
                  line.type === 'added'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : line.type === 'removed'
                      ? 'text-red-500 dark:text-red-400'
                      : 'text-neutral-400';

                return (
                  <div key={idx} className={`flex items-start px-3 py-0.5 leading-5 ${bgClass}`}>
                    <span className="w-9 text-right pr-2 text-[10px] text-neutral-400 select-none flex-shrink-0">
                      {line.oldLineNumber ?? ''}
                    </span>
                    <span className="w-9 text-right pr-2 text-[10px] text-neutral-400 select-none flex-shrink-0">
                      {line.newLineNumber ?? ''}
                    </span>
                    <span className={`w-4 text-center font-bold flex-shrink-0 ${markerColor}`}>
                      {marker}
                    </span>
                    <span className="whitespace-pre-wrap break-all flex-1">
                      {line.content || ' '}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-2 divide-x divide-neutral-200 dark:divide-neutral-800 min-h-full">
              <div className="overflow-x-auto">
                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500 bg-neutral-100 dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800">
                  {t('修改前 (原文)')}
                </div>
                {diffResult.lines
                  .filter((l) => l.type !== 'added')
                  .map((line, idx) => (
                    <div
                      key={idx}
                      className={`flex items-start px-3 py-0.5 leading-5 ${
                        line.type === 'removed'
                          ? 'bg-red-500/10 dark:bg-red-500/15 text-red-900 dark:text-red-200'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <span className="w-8 text-right pr-2 text-[10px] text-neutral-400 select-none flex-shrink-0">
                        {line.oldLineNumber ?? ''}
                      </span>
                      <span className="whitespace-pre-wrap break-all flex-1">
                        {line.content || ' '}
                      </span>
                    </div>
                  ))}
              </div>
              <div className="overflow-x-auto">
                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500 bg-neutral-100 dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800">
                  {t('修改后 (AI 建议)')}
                </div>
                {diffResult.lines
                  .filter((l) => l.type !== 'removed')
                  .map((line, idx) => (
                    <div
                      key={idx}
                      className={`flex items-start px-3 py-0.5 leading-5 ${
                        line.type === 'added'
                          ? 'bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <span className="w-8 text-right pr-2 text-[10px] text-neutral-400 select-none flex-shrink-0">
                        {line.newLineNumber ?? ''}
                      </span>
                      <span className="whitespace-pre-wrap break-all flex-1">
                        {line.content || ' '}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="px-5 py-2 bg-red-50 dark:bg-red-950/40 border-t border-red-200 dark:border-red-900/60 text-xs text-red-600 dark:text-red-400 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{t(errorMsg)}</span>
          </div>
        )}

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#18181B] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
            <ShieldCheck className="w-4 h-4 text-emerald-500 flex-shrink-0" />
            <span>
              {canWriteToDisk
                ? t('只读沙箱保护：点击确认后将写入 {path}', {
                    path: activeDocument.filePath || '',
                  })
                : t('当前文档为会话/Web 视图：确认后将更新阅读区内容（可随时导出 .md）')}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closePatchModal}
              className="px-3.5 py-1.5 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
            >
              {t('取消')}
            </button>
            <button
              type="button"
              onClick={handleApplyToDraft}
              disabled={!hasChanges}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-lg transition-colors disabled:opacity-50"
            >
              <FileEdit className="w-3.5 h-3.5" />
              <span>{t('放入编辑草稿')}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmPatch()}
              disabled={!hasChanges || isApplying}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-fox-orange hover:bg-fox-darkOrange rounded-lg shadow-sm transition-colors disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                {isApplying
                  ? t('写入中…')
                  : canWriteToDisk
                    ? t('确认并 Patch 回源文件')
                    : t('确认应用到文档')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
