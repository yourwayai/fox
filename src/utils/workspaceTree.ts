import { WorkspaceNode, WorkspaceState } from '../types';

export const WORKSPACE_MD_EXTENSIONS = ['.md', '.markdown', '.mdown', '.mkdn'];

export const IGNORED_WORKSPACE_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'target',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
]);

export function isMarkdownFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return WORKSPACE_MD_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function shouldIgnoreWorkspaceDir(dirName: string): boolean {
  return IGNORED_WORKSPACE_DIRS.has(dirName);
}

export function sortWorkspaceNodes(nodes: WorkspaceNode[]): WorkspaceNode[] {
  return [...nodes].sort((a, b) => {
    if (a.isDir !== b.isDir) {
      return a.isDir ? -1 : 1;
    }
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}

function sortTreeRecursively(nodes: WorkspaceNode[]): WorkspaceNode[] {
  return sortWorkspaceNodes(
    nodes.map((node) =>
      node.isDir && node.children
        ? { ...node, children: sortTreeRecursively(node.children) }
        : node
    )
  );
}

/**
 * Builds a clean, sorted WorkspaceState tree from relative file entries
 * (used for browser directory uploads and automated testing).
 */
export function buildWorkspaceTreeFromRelativeFiles(
  files: Array<{ relativePath: string; path: string; size?: number }>,
  rootName: string,
  rootPath = rootName,
  isWebSession = false
): WorkspaceState {
  const rootChildren: WorkspaceNode[] = [];
  const dirMap = new Map<string, WorkspaceNode>();
  let totalFiles = 0;

  for (const file of files) {
    const normalizedRel = file.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalizedRel) continue;

    const segments = normalizedRel.split('/').filter(Boolean);
    if (segments.length === 0) continue;

    const fileName = segments[segments.length - 1];
    if (!isMarkdownFileName(fileName)) continue;

    const dirSegments = segments.slice(0, -1);
    if (dirSegments.some((seg) => shouldIgnoreWorkspaceDir(seg))) continue;

    let currentChildren = rootChildren;
    let currentRelPath = '';

    for (const dirName of dirSegments) {
      currentRelPath = currentRelPath ? `${currentRelPath}/${dirName}` : dirName;
      let dirNode = dirMap.get(currentRelPath);
      if (!dirNode) {
        dirNode = {
          name: dirName,
          path: `${rootPath}/${currentRelPath}`,
          relativePath: currentRelPath,
          isDir: true,
          children: [],
        };
        dirMap.set(currentRelPath, dirNode);
        currentChildren.push(dirNode);
      }
      currentChildren = dirNode.children!;
    }

    currentChildren.push({
      name: fileName,
      path: file.path,
      relativePath: normalizedRel,
      isDir: false,
      size: file.size,
    });
    totalFiles++;
  }

  return {
    rootPath,
    rootName,
    nodes: sortTreeRecursively(rootChildren),
    totalFiles,
    truncated: false,
    lastScannedAt: Date.now(),
    isWebSession,
  };
}

/**
 * Filters workspace tree nodes by query string against file/folder name or relative path.
 * Preserves ancestor directories whenever any descendant matches.
 */
export function filterWorkspaceTree(nodes: WorkspaceNode[], query: string): WorkspaceNode[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return nodes;

  const result: WorkspaceNode[] = [];
  for (const node of nodes) {
    if (node.isDir) {
      const filteredChildren = node.children ? filterWorkspaceTree(node.children, clean) : [];
      const selfMatches =
        node.name.toLowerCase().includes(clean) ||
        node.relativePath.toLowerCase().includes(clean);

      if (filteredChildren.length > 0) {
        result.push({ ...node, children: filteredChildren });
      } else if (selfMatches && node.children && node.children.length > 0) {
        result.push(node);
      }
    } else if (
      node.name.toLowerCase().includes(clean) ||
      node.relativePath.toLowerCase().includes(clean)
    ) {
      result.push(node);
    }
  }
  return result;
}

/**
 * Collects all directory relativePaths in the workspace tree (for expand/collapse all).
 */
export function collectWorkspaceFolderPaths(nodes: WorkspaceNode[]): string[] {
  const paths: string[] = [];
  for (const node of nodes) {
    if (node.isDir) {
      paths.push(node.relativePath);
      if (node.children) {
        paths.push(...collectWorkspaceFolderPaths(node.children));
      }
    }
  }
  return paths;
}

/**
 * Returns ancestor directory relativePaths leading to a file matching `targetPath` or `targetRelativePath`.
 */
export function findAncestorDirsForPath(
  nodes: WorkspaceNode[],
  targetPath: string
): string[] {
  for (const node of nodes) {
    if (!node.isDir) {
      if (node.path === targetPath || node.relativePath === targetPath) {
        return [];
      }
    } else if (node.children) {
      const childAncestors = findAncestorDirsForPath(node.children, targetPath);
      const foundInBranch =
        childAncestors.length > 0 ||
        node.children.some(
          (c) => !c.isDir && (c.path === targetPath || c.relativePath === targetPath)
        );
      if (foundInBranch) {
        return [node.relativePath, ...childAncestors];
      }
    }
  }
  return [];
}

/**
 * Finds the best initial Markdown file to open when loading a new workspace:
 * prefers root README.md (case-insensitive), otherwise falls back to first Markdown file.
 */
export function pickDefaultWorkspaceFile(nodes: WorkspaceNode[]): WorkspaceNode | null {
  const rootReadme = nodes.find(
    (n) => !n.isDir && n.name.toLowerCase() === 'readme.md'
  );
  if (rootReadme) return rootReadme;

  for (const node of nodes) {
    if (!node.isDir) return node;
    if (node.children) {
      const nested = pickDefaultWorkspaceFile(node.children);
      if (nested) return nested;
    }
  }
  return null;
}

export function countMarkdownFiles(nodes: WorkspaceNode[]): number {
  let count = 0;
  for (const node of nodes) {
    if (node.isDir && node.children) {
      count += countMarkdownFiles(node.children);
    } else if (!node.isDir) {
      count++;
    }
  }
  return count;
}
