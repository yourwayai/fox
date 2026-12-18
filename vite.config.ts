import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Split stable third-party code into vendor chunks so the entry chunk stays
 * lean and vendor chunks cache independently across releases.
 *
 * The Markdown pipeline (react-markdown + remark/rehype/micromark/mdast/hast)
 * is grouped into `vendor-markdown`, together with KaTeX which rehype-katex
 * statically imports. KaTeX CSS is emitted as its own `vendor-katex-*.css`.
 */
const MARKDOWN_VENDOR = [
  '/react-markdown/',
  '/remark-',
  '/rehype-',
  '/micromark',
  '/mdast-util-',
  '/hast-util-',
  '/unified/',
  '/unist-util-',
  '/vfile/',
  '/property-information/',
  '/decode-named-character-reference/',
  '/character-entities',
  '/devlop/',
  '/bail/',
  '/trough/',
  '/ccount/',
  '/is-plain-obj/',
  '/longest-streak/',
  '/markdown-table/',
  '/zwitch/',
  '/space-separated-tokens/',
  '/comma-separated-tokens/',
  '/html-url-attributes/',
  '/trim-lines/',
  '/style-to-object/',
  '/style-to-js/',
  '/inline-style-parser/',
  '/web-namespaces/',
  '/github-slugger/',
  '/@ungap/',
  '/estree-util-',
  '/katex/',
  '/@katex/',
];

function manualChunks(id: string): string | undefined {
  if (!id.includes('node_modules')) return undefined;
  const normalized = id.replace(/\\/g, '/');

  // Mermaid and its diagram runtimes are already split by the library's own
  // dynamic imports — never force them into shared vendor chunks.
  if (/\/mermaid\/|\/elkjs\/|\/cytoscape|\/d3-|\/dagre|@mermaid-js/.test(normalized)) {
    return undefined;
  }

  if (normalized.includes('/katex/')) return 'vendor-katex';
  if (normalized.includes('/prismjs/')) return 'vendor-prism';
  if (normalized.includes('/dompurify/')) return 'vendor-dompurify';
  if (MARKDOWN_VENDOR.some((part) => normalized.includes(part))) return 'vendor-markdown';

  // React runtime and small helpers every screen needs stay in the entry chunk.
  return undefined;
}

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // Avoid EMFILE (too many open files) in constrained CI/Amplify containers
      // when Rollup traverses large barrel exports such as lucide-react.
      maxParallelFileOps: 5,
      output: {
        manualChunks,
      },
    },
  },
});
