export interface PatchTargetSpan {
  start: number;
  end: number;
  startLine: number; // 1-based inclusive
  endLine: number;   // 1-based inclusive
  matchedText: string;
  matchType: 'exact' | 'normalized' | 'markdown_aligned';
}

export interface DiffLine {
  type: 'unchanged' | 'removed' | 'added';
  content: string;
  oldLineNumber?: number;
  newLineNumber?: number;
}

export interface DiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
}

/**
 * Strips common Markdown syntax tokens so rendered DOM selection text
 * can be aligned back to raw Markdown source lines.
 */
export function stripMarkdownSyntax(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^\s{0,3}>\s?/, '')
        .replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/, '')
        .replace(/^\s*\d+\.\s+/, '')
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/(\*\*|__)(.*?)\1/g, '$2')
        .replace(/(\*|_)(.*?)\1/g, '$2')
        .replace(/~~(.*?)~~/g, '$1')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((l) => l.length > 0)
    .join('\n');
}

function getLineOffsets(text: string): Array<{ start: number; end: number; raw: string }> {
  const result: Array<{ start: number; end: number; raw: string }> = [];
  let pos = 0;
  const parts = text.split('\n');
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i];
    const start = pos;
    const end = pos + raw.length;
    result.push({ start, end, raw });
    pos = end + 1;
  }
  return result;
}

function offsetToLineNumber(text: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Locates the raw Markdown source range corresponding to a rendered selection quote.
 * Supports exact matching, whitespace-normalized matching, and Markdown-syntax-aware line alignment.
 */
export function locatePatchTarget(
  docContent: string,
  quoteText: string
): PatchTargetSpan | null {
  if (!docContent || !quoteText || !quoteText.trim()) return null;

  const trimmedQuote = quoteText.trim();

  // 1. Exact substring match
  const exactIdx = docContent.indexOf(trimmedQuote);
  if (exactIdx >= 0) {
    const end = exactIdx + trimmedQuote.length;
    return {
      start: exactIdx,
      end,
      startLine: offsetToLineNumber(docContent, exactIdx),
      endLine: offsetToLineNumber(docContent, end),
      matchedText: docContent.slice(exactIdx, end),
      matchType: 'exact',
    };
  }

  // 2. Line-by-line normalized & Markdown-stripped alignment
  const lineOffsets = getLineOffsets(docContent);
  const strippedQuery = stripMarkdownSyntax(trimmedQuote);
  if (!strippedQuery) return null;

  const queryLines = strippedQuery.split('\n').filter(Boolean);
  const compactQuery = queryLines.join(' ');
  const strippedSourceLines = lineOffsets.map((l) => stripMarkdownSyntax(l.raw));

  // Try single-line containment when selection falls inside one paragraph line
  if (queryLines.length === 1) {
    for (let i = 0; i < strippedSourceLines.length; i++) {
      if (strippedSourceLines[i] && strippedSourceLines[i].includes(compactQuery)) {
        const line = lineOffsets[i];
        return {
          start: line.start,
          end: line.end,
          startLine: i + 1,
          endLine: i + 1,
          matchedText: docContent.slice(line.start, line.end),
          matchType:
            line.raw.trim() === trimmedQuote ? 'normalized' : 'markdown_aligned',
        };
      }
    }
  }

  // Sliding window over non-empty source lines for multi-line blocks
  const nonEmptyIndices: number[] = [];
  for (let i = 0; i < strippedSourceLines.length; i++) {
    if (strippedSourceLines[i].length > 0) {
      nonEmptyIndices.push(i);
    }
  }

  for (let i = 0; i < nonEmptyIndices.length; i++) {
    let combined = '';
    for (let j = i; j < Math.min(nonEmptyIndices.length, i + queryLines.length + 4); j++) {
      const srcIdx = nonEmptyIndices[j];
      combined = combined ? `${combined} ${strippedSourceLines[srcIdx]}` : strippedSourceLines[srcIdx];
      if (combined === compactQuery || combined.includes(compactQuery)) {
        const firstLineIdx = nonEmptyIndices[i];
        const lastLineIdx = srcIdx;
        const start = lineOffsets[firstLineIdx].start;
        const end = lineOffsets[lastLineIdx].end;
        return {
          start,
          end,
          startLine: firstLineIdx + 1,
          endLine: lastLineIdx + 1,
          matchedText: docContent.slice(start, end),
          matchType: 'markdown_aligned',
        };
      }
      if (combined.length > compactQuery.length + 120) break;
    }
  }

  return null;
}

/**
 * Extracts the best candidate replacement text from an AI assistant response.
 * Prefers ```markdown / ```md fenced blocks, then generic fenced blocks, else the full reply.
 */
export function extractSuggestedReplacement(assistantContent: string): {
  suggestedText: string;
  source: 'code_block' | 'full_reply';
} {
  const trimmed = (assistantContent || '').trim();
  if (!trimmed) {
    return { suggestedText: '', source: 'full_reply' };
  }

  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  const blocks: Array<{ lang: string; body: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    const lang = (match[1] || '').toLowerCase();
    const body = match[2].replace(/\n$/, '');
    if (body.trim()) {
      blocks.push({ lang, body });
    }
  }

  if (blocks.length > 0) {
    const mdBlocks = blocks.filter((b) => b.lang === 'markdown' || b.lang === 'md');
    if (mdBlocks.length > 0) {
      const bestMd = mdBlocks.reduce((best, cur) =>
        cur.body.length >= best.body.length ? cur : best
      );
      return { suggestedText: bestMd.body, source: 'code_block' };
    }

    const nonMermaid = blocks.filter((b) => b.lang !== 'mermaid');
    if (nonMermaid.length > 0) {
      const bestBlock = nonMermaid.reduce((best, cur) =>
        cur.body.length >= best.body.length ? cur : best
      );
      return { suggestedText: bestBlock.body, source: 'code_block' };
    }
  }

  return { suggestedText: trimmed, source: 'full_reply' };
}

/**
 * Computes a clean line-by-line LCS diff with prefix/suffix trimming for speed.
 */
export function computeLineDiff(originalText: string, proposedText: string): DiffResult {
  const oldLines = originalText.replace(/\r\n/g, '\n').split('\n');
  const newLines = proposedText.replace(/\r\n/g, '\n').split('\n');

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  const resultLines: DiffLine[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  // Prefix unchanged
  for (let i = 0; i < prefix; i++) {
    resultLines.push({
      type: 'unchanged',
      content: oldLines[i],
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
    });
    unchangedCount++;
  }

  const m = midOld.length;
  const n = midNew.length;

  if (m === 0 && n === 0) {
    // Nothing in middle
  } else if (m * n > 250_000) {
    // Safety fallback for extremely large diff blocks
    for (let i = 0; i < m; i++) {
      resultLines.push({
        type: 'removed',
        content: midOld[i],
        oldLineNumber: prefix + i + 1,
      });
      removedCount++;
    }
    for (let j = 0; j < n; j++) {
      resultLines.push({
        type: 'added',
        content: midNew[j],
        newLineNumber: prefix + j + 1,
      });
      addedCount++;
    }
  } else {
    // Standard DP LCS table
    const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        resultLines.push({
          type: 'unchanged',
          content: midOld[i],
          oldLineNumber: prefix + i + 1,
          newLineNumber: prefix + j + 1,
        });
        unchangedCount++;
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        resultLines.push({
          type: 'removed',
          content: midOld[i],
          oldLineNumber: prefix + i + 1,
        });
        removedCount++;
        i++;
      } else {
        resultLines.push({
          type: 'added',
          content: midNew[j],
          newLineNumber: prefix + j + 1,
        });
        addedCount++;
        j++;
      }
    }
    while (i < m) {
      resultLines.push({
        type: 'removed',
        content: midOld[i],
        oldLineNumber: prefix + i + 1,
      });
      removedCount++;
      i++;
    }
    while (j < n) {
      resultLines.push({
        type: 'added',
        content: midNew[j],
        newLineNumber: prefix + j + 1,
      });
      addedCount++;
      j++;
    }
  }

  // Suffix unchanged
  for (let s = 0; s < suffix; s++) {
    const oldIdx = oldLines.length - suffix + s;
    const newIdx = newLines.length - suffix + s;
    resultLines.push({
      type: 'unchanged',
      content: oldLines[oldIdx],
      oldLineNumber: oldIdx + 1,
      newLineNumber: newIdx + 1,
    });
    unchangedCount++;
  }

  return {
    lines: resultLines,
    addedCount,
    removedCount,
    unchangedCount,
  };
}

/**
 * Applies a targeted patch or full replacement to the Markdown document content.
 */
export function applyPatchToDocument(
  docContent: string,
  targetSpan: PatchTargetSpan | null,
  replacementText: string
): string {
  if (!targetSpan) {
    return replacementText;
  }
  return (
    docContent.slice(0, targetSpan.start) +
    replacementText +
    docContent.slice(targetSpan.end)
  );
}
