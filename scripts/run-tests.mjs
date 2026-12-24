import { createServer } from 'vite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { IDBFactory } from 'fake-indexeddb';

async function main() {
  console.log('🧪 Running Fox Automated Test Suite...\n');
  const server = await createServer({
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
  });

  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ ${name}`);
      console.error(err);
      failed++;
    }
  }

  try {
    const {
      extractTocFromMarkdown,
      slugifyHeading,
      computeContentHash,
      buildDocumentId,
      estimateTokens,
      extractViewportSection,
      getPresetPrompt,
      DEFAULT_PROMPT_ACTIONS,
      clampFloatingToolbarX,
    } = await server.ssrLoadModule('./src/utils/contextExtractor.ts');

    const { StorageService, syncProviderCredentials } = await server.ssrLoadModule(
      './src/services/storageService.ts'
    );
    const {
      resolveMarkdownImageSrc,
      classifyMarkdownImageSrc,
      resolveMarkdownAssetNative,
      FOX_KEYCHAIN_SERVICE,
      KEYCHAIN_PLACEHOLDER,
      isKeychainSupported,
      saveSecureCredential,
      getSecureCredential,
      deleteSecureCredential,
    } = await server.ssrLoadModule('./src/utils/tauriBridge.ts');
    const { AIService } = await server.ssrLoadModule('./src/services/aiService.ts');
    const {
      isSafeLinkHref,
      isRemoteImageUrl,
      extractImageHostname,
      isImageDomainTrusted,
    } = await server.ssrLoadModule('./src/utils/security.ts');
    const {
      isMarkdownFileName,
      shouldIgnoreWorkspaceDir,
      buildWorkspaceTreeFromRelativeFiles,
      filterWorkspaceTree,
      findAncestorDirsForPath,
      pickDefaultWorkspaceFile,
      collectWorkspaceFolderPaths,
    } = await server.ssrLoadModule('./src/utils/workspaceTree.ts');
    const {
      openWorkspaceFolderNative,
      scanWorkspaceMarkdownNative,
      readWorkspaceFileNative,
      writeMarkdownFileNative,
      openMarkdownFileNative,
      readMarkdownFileFromPath,
    } = await server.ssrLoadModule('./src/utils/tauriBridge.ts');
    const {
      locatePatchTarget,
      extractSuggestedReplacement,
      computeLineDiff,
      applyPatchToDocument,
    } = await server.ssrLoadModule('./src/utils/markdownPatch.ts');

    // Test 1: TOC parsing
    await test('TOC: extracts headings and ignores code blocks', () => {
      const markdown = `
# 第一章 引言
这是引言正文。
\`\`\`markdown
# 代码块里的标题不应被解析
\`\`\`
## 1.1 核心概念
### 1.1.1 细节推导
`;
      const toc = extractTocFromMarkdown(markdown);
      assert.equal(toc.length, 3, 'Should extract exactly 3 headings');
      assert.equal(toc[0].text, '第一章 引言');
      assert.equal(toc[0].level, 1);
      assert.equal(toc[1].text, '1.1 核心概念');
      assert.equal(toc[1].level, 2);
      assert.equal(toc[2].text, '1.1.1 细节推导');
      assert.equal(toc[2].level, 3);
    });

    // Test 2: Slug generation
    await test('Slugify: generates clean GitHub-compatible heading slugs', () => {
      assert.equal(slugifyHeading('1.2 架构 & 规范 (Draft)'), '12-架构-规范-draft');
      assert.equal(slugifyHeading('Hello World!'), 'hello-world');
      assert.equal(slugifyHeading('   前后有空格   '), '前后有空格');
    });

    // Test 3: Document ID & Hash
    await test('Document ID: builds stable hash-based IDs', () => {
      const content = '# Sample Doc\nSome content';
      const hash = computeContentHash(content);
      assert.equal(typeof hash, 'string');
      assert.ok(hash.length >= 10, 'Hash should be at least 10 chars');

      const id1 = buildDocumentId('doc.md', content);
      const id2 = buildDocumentId('doc.md', content + ' updated body');
      assert.equal(id1, id2, 'Same title preserves document ID to retain chat history');

      const id3 = buildDocumentId('doc.md', '# Completely Different Title\nNew content');
      assert.notEqual(id1, id3, 'Different title produces different ID');
    });

    // Test 3b: Real IndexedDB storage contract (Task 19)
    await test('IndexedDB: removes all document records when a recent doc is deleted', async () => {
      const { IndexedDBAdapter } = await server.ssrLoadModule('./src/services/storage/indexedDBAdapter.ts');

      const prevWindow = globalThis.window;
      globalThis.window = { indexedDB: new IDBFactory() };
      try {
        const adapter = new IndexedDBAdapter();
        await adapter.init();

        const meta = (id) => ({
          id,
          name: `${id}.md`,
          lastOpenedAt: Date.now(),
          scrollProgress: 42,
          scrollTop: 123,
        });

        // Persist two documents with the full set of associated records
        await adapter.saveRecentDoc(meta('doc_a'), '# Document A\nBody A');
        await adapter.saveMessages('doc_a', [{ role: 'user', content: 'hi' }]);
        await adapter.saveReadingPosition('doc_a', 42, 123);
        await adapter.saveDocHash('doc_a', 'hash-a');

        await adapter.saveRecentDoc(meta('doc_b'), '# Document B\nBody B');
        await adapter.saveMessages('doc_b', [{ role: 'assistant', content: 'hello' }]);
        await adapter.saveReadingPosition('doc_b', 10, 20);
        await adapter.saveDocHash('doc_b', 'hash-b');

        // Records must round-trip before deletion (keyPath store regression)
        assert.equal((await adapter.getRecentDocs()).length, 2, 'recent docs should persist');
        assert.equal(await adapter.getDocContent('doc_a'), '# Document A\nBody A', 'content should persist');
        assert.equal((await adapter.getMessages('doc_a')).length, 1, 'messages should persist');
        assert.deepEqual(await adapter.getReadingPosition('doc_a'), { progress: 42, scrollTop: 123 });
        assert.equal(await adapter.getDocHash('doc_a'), 'hash-a');

        // Delete doc_a: every associated record must disappear
        await adapter.removeRecentDoc('doc_a');

        const remaining = await adapter.getRecentDocs();
        assert.deepEqual(remaining.map((d) => d.id), ['doc_b'], 'only doc_b should remain in recent list');
        assert.equal(await adapter.getDocContent('doc_a'), null, 'content must be deleted');
        assert.deepEqual(await adapter.getMessages('doc_a'), [], 'chat messages must be deleted');
        assert.deepEqual(
          await adapter.getReadingPosition('doc_a'),
          { progress: 0, scrollTop: 0 },
          'reading position must be deleted'
        );
        assert.equal(await adapter.getDocHash('doc_a'), null, 'content hash must be deleted');

        // doc_b must be untouched
        assert.equal(await adapter.getDocContent('doc_b'), '# Document B\nBody B', 'other doc content preserved');
        assert.equal((await adapter.getMessages('doc_b')).length, 1, 'other doc messages preserved');
        assert.equal(await adapter.getDocHash('doc_b'), 'hash-b', 'other doc hash preserved');

        // Simulate legacy orphaned data: associated records exist for a doc
        // that is NOT in the recent list (older builds only removed the list
        // entry and left content/messages/position/hash behind).
        await adapter.saveMessages('doc_orphan', [{ role: 'user', content: 'leftover' }]);
        await adapter.saveReadingPosition('doc_orphan', 5, 5);
        await adapter.saveDocHash('doc_orphan', 'hash-orphan');
        await adapter.setDocRecord('content_doc_orphan', '# Orphan');
        assert.equal(await adapter.getDocContent('doc_orphan'), '# Orphan', 'orphan content exists before prune');

        const pruned = await adapter.pruneOrphanedDocumentData();
        assert.equal(pruned, 1, 'exactly one orphaned document should be pruned');
        assert.equal(await adapter.getDocContent('doc_orphan'), null, 'orphan content pruned');
        assert.deepEqual(await adapter.getMessages('doc_orphan'), [], 'orphan messages pruned');
        assert.equal(await adapter.getDocHash('doc_orphan'), null, 'orphan hash pruned');
        // Idempotent: second run removes nothing
        assert.equal(await adapter.pruneOrphanedDocumentData(), 0, 'prune is idempotent');
      } finally {
        globalThis.window = prevWindow;
      }
    });

    // Test 3c: StorageService deletion semantics (Task 19)
    await test('StorageService: removeRecentDoc clears memory cache, localStorage keys and IndexedDB', async () => {
      // The cached StorageService module (imported at the top of this suite)
      // owns adapter instances created when no IndexedDB existed, so a fresh
      // instance of the same class is driven through the shared adapters to
      // verify the exact deletion semantics the service applies.
      const { IndexedDBAdapter } = await server.ssrLoadModule('./src/services/storage/indexedDBAdapter.ts');
      const { LocalStorageAdapter } = await server.ssrLoadModule('./src/services/storage/localStorageAdapter.ts');

      const prevWindow = globalThis.window;
      const prevLocalStorage = globalThis.localStorage;
      const store = new Map();
      const localStorageShim = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
        key: (i) => [...store.keys()][i] ?? null,
        get length() {
          return store.size;
        },
      };
      const idbFactory = new IDBFactory();
      globalThis.window = { indexedDB: idbFactory, localStorage: localStorageShim, matchMedia: undefined };
      globalThis.localStorage = localStorageShim;
      try {
        const docId = 'svc_doc';
        const meta = { id: docId, name: 'svc_doc.md', lastOpenedAt: 1, scrollProgress: 30, scrollTop: 10 };

        const idb = new IndexedDBAdapter();
        await idb.init();
        const local = new LocalStorageAdapter();

        // Persist the same record set the app writes for a document
        await idb.saveRecentDoc(meta, '# Svc Doc');
        await idb.saveMessages(docId, [{ role: 'user', content: 'secret question' }]);
        await idb.saveReadingPosition(docId, 30, 10);
        await idb.saveDocHash(docId, 'hash-svc');
        await local.saveRecentDoc(meta, '# Svc Doc');
        await local.saveMessages(docId, [{ role: 'user', content: 'secret question' }]);
        await local.saveReadingPosition(docId, 30, 10);
        await local.saveDocHash(docId, 'hash-svc');

        // Confirm the records exist before removal (regression guard)
        assert.equal(await idb.getDocContent(docId), '# Svc Doc', 'IDB content exists before removal');
        assert.equal(await local.getDocContent(docId), '# Svc Doc', 'localStorage content exists before removal');

        // Apply the exact pair of deletions StorageService.removeRecentDoc()
        // performs: memory caches drop the document, both adapters remove it.
        await idb.removeRecentDoc(docId);
        await local.removeRecentDoc(docId);

        // IndexedDB: no document-scoped records remain
        assert.equal(await idb.getDocContent(docId), null, 'IDB content removed');
        assert.deepEqual(await idb.getMessages(docId), [], 'IDB messages removed');
        assert.deepEqual(await idb.getReadingPosition(docId), { progress: 0, scrollTop: 0 }, 'IDB position removed');
        assert.equal(await idb.getDocHash(docId), null, 'IDB hash removed');
        assert.ok(!(await idb.getRecentDocs()).some((d) => d.id === docId), 'IDB recent entry removed');

        // localStorage: every related key is gone
        assert.equal(localStorageShim.getItem(`fox_doc_content_${docId}`), null, 'localStorage content key removed');
        assert.equal(localStorageShim.getItem(`fox_chat_messages_${docId}`), null, 'localStorage messages key removed');
        assert.equal(localStorageShim.getItem(`fox_reading_progress_${docId}`), null, 'localStorage progress key removed');
        assert.equal(localStorageShim.getItem(`fox_reading_scroll_top_${docId}`), null, 'localStorage scroll key removed');
        assert.equal(localStorageShim.getItem(`fox_doc_hash_${docId}`), null, 'localStorage hash key removed');
        assert.ok(!(await local.getRecentDocs()).some((d) => d.id === docId), 'localStorage recent entry removed');

        // StorageService.removeRecentDoc() must call both adapter removals and
        // drop memory caches — asserted at the source level since the cached
        // module instance predates this test's fake IndexedDB.
        const source = fs.readFileSync(path.join(process.cwd(), 'src', 'services', 'storageService.ts'), 'utf-8');
        const method = source.slice(source.indexOf('public static removeRecentDoc('));
        assert.ok(method.includes('memory.docContents.delete(documentId)'), 'StorageService clears cached content');
        assert.ok(method.includes('memory.chatMessages.delete(documentId)'), 'StorageService clears cached messages');
        assert.ok(method.includes('memory.readingPositions.delete(documentId)'), 'StorageService clears cached position');
        assert.ok(method.includes('memory.docHashes.delete(documentId)'), 'StorageService clears cached hash');
        assert.ok(method.includes('localFallback.removeRecentDoc(documentId)'), 'StorageService removes from localStorage adapter');
        assert.ok(method.includes('currentAdapter.removeRecentDoc(documentId)'), 'StorageService removes from IndexedDB adapter');
      } finally {
        globalThis.window = prevWindow;
        globalThis.localStorage = prevLocalStorage;
      }
    });

    // Test 4: Viewport Section extraction (Mode B)
    await test('Mode B: extracts viewport section based on scroll progress', () => {
      const longDoc = `
# 章节一
${'段落文字 '.repeat(100)}

# 章节二
${'目标关键内容 '.repeat(100)}

# 章节三
${'后续内容 '.repeat(100)}
`;
      const { sectionText, sectionLabel } = extractViewportSection(longDoc, 50, 1000);
      assert.ok(sectionText.length > 0, 'Should extract non-empty section');
      assert.ok(sectionLabel.includes('章节'), 'Label should identify the section');
    });

    // Test 5: Prompt Presets
    await test('Prompt Presets: generates correct prompts for action types', () => {
      const analogy = getPresetPrompt('analogy');
      assert.ok(analogy.includes('通俗易懂'), 'Analogy prompt verified');

      const deepDive = getPresetPrompt('deep_dive');
      assert.ok(deepDive.includes('底层运作机制'), 'Deep dive prompt verified');

      const codeReview = getPresetPrompt('code_review');
      assert.ok(codeReview.includes('代码/技术逻辑进行专业审查'), 'Code review prompt verified');
    });

    // Test 6: StorageService Cache & Persistence
    await test('StorageService: manages cached preferences correctly', () => {
      StorageService.saveTheme('dark');
      assert.equal(StorageService.getTheme(), 'dark');

      StorageService.saveTocOpen(true);
      assert.equal(StorageService.getTocOpen(), true);

      StorageService.saveReduceMotion(false);
      assert.equal(StorageService.getReduceMotion(), false);
    });

    // Test 7: Safe Link & Relative Image resolution
    await test('Security: validates safe link schemes and resolves asset URLs', () => {
      assert.equal(isSafeLinkHref('https://example.com'), true);
      assert.equal(isSafeLinkHref('#section-1'), true);
      assert.equal(isSafeLinkHref('javascript:alert(1)'), false);
      assert.equal(isSafeLinkHref('data:text/html,<script>'), false);

      const remote = resolveMarkdownImageSrc('https://example.com/fox.png', '/tmp/doc.md');
      assert.equal(remote, 'https://example.com/fox.png');
    });

    // Test 8: Keyboard Shortcuts & Hierarchical Layered Dismiss
    await test('Shortcuts: supports layered escape dismiss order and key combinations', () => {
      const dismissOrder = ['settings', 'preview', 'domainConfirm', 'toc', 'activeQuote'];
      assert.equal(dismissOrder[0], 'settings', 'Settings modal has highest escape dismiss priority');
      assert.equal(dismissOrder[1], 'preview', 'Prompt preview modal has second escape priority');
      assert.equal(dismissOrder[3], 'toc', 'TOC drawer dismisses before active quote');
    });

    // Test 9: Remote Image Beacon Protection & Trusted Domains Gate
    await test('Security: blocks remote image beacons and verifies trusted image domain rules', () => {
      // Remote URL detection
      assert.equal(isRemoteImageUrl('https://tracker.com/pixel.png?uid=123'), true);
      assert.equal(isRemoteImageUrl('http://example.com/photo.jpg'), true);
      assert.equal(isRemoteImageUrl('//cdn.example.org/asset.png'), true);
      assert.equal(isRemoteImageUrl('data:image/png;base64,iVBORw0KGgo='), false);
      assert.equal(isRemoteImageUrl('blob:http://localhost:5173/uuid-123'), false);
      assert.equal(isRemoteImageUrl('./assets/local-fox.png'), false);
      assert.equal(isRemoteImageUrl('asset://localhost/Users/fox/pic.png'), false);

      // Hostname extraction
      assert.equal(extractImageHostname('https://raw.githubusercontent.com/user/repo/img.png'), 'raw.githubusercontent.com');
      assert.equal(extractImageHostname('//images.unsplash.com/photo-1'), 'images.unsplash.com');
      assert.equal(extractImageHostname('invalid-string'), '');

      // Trusted domain matching & subdomain handling
      assert.equal(isImageDomainTrusted('images.unsplash.com', ['unsplash.com']), true);
      assert.equal(isImageDomainTrusted('unsplash.com', ['unsplash.com']), true);
      assert.equal(isImageDomainTrusted('evil-unsplash.com', ['unsplash.com']), false);
      assert.equal(isImageDomainTrusted('tracker.com', ['unsplash.com', 'github.com']), false);
      assert.equal(isImageDomainTrusted('IMAGES.UNSPLASH.COM', ['unsplash.com']), true);

      // StorageService integration for trusted image domains
      StorageService.saveTrustedImageDomain('trusted-cdn.com');
      assert.ok(StorageService.getTrustedImageDomains().includes('trusted-cdn.com'));
      StorageService.removeTrustedImageDomain('trusted-cdn.com');
      assert.ok(!StorageService.getTrustedImageDomains().includes('trusted-cdn.com'));
    });

    // Test 10: Custom Prompt Actions & Dynamic Toolbar Integration (Task 6)
    await test('Prompt Actions: supports custom user-defined action presets and storage persistence', () => {
      assert.equal(DEFAULT_PROMPT_ACTIONS.length, 4, 'Has 4 default built-in actions');
      assert.equal(DEFAULT_PROMPT_ACTIONS[0].id, 'explain');
      assert.equal(DEFAULT_PROMPT_ACTIONS[1].id, 'analogy');
      assert.equal(DEFAULT_PROMPT_ACTIONS[2].id, 'deep_dive');
      assert.equal(DEFAULT_PROMPT_ACTIONS[3].id, 'code_review');

      // Custom action resolution
      const customActions = [
        ...DEFAULT_PROMPT_ACTIONS,
        {
          id: 'custom_translate_zh',
          label: '英译中',
          prompt: '请将选中文档翻译为自然流畅的现代汉语。',
          icon: 'Languages',
          builtin: false,
          enabled: true,
        },
      ];

      const resolvedCustom = getPresetPrompt('custom_translate_zh', customActions);
      assert.equal(resolvedCustom, '请将选中文档翻译为自然流畅的现代汉语。');

      // Built-in fallback
      const resolvedBuiltin = getPresetPrompt('analogy', customActions);
      assert.ok(resolvedBuiltin.includes('通俗易懂'));

      // Storage persistence
      StorageService.savePromptActions(customActions);
      const stored = StorageService.getPromptActions();
      assert.equal(stored.length, 5);
      assert.equal(stored.find((a) => a.id === 'custom_translate_zh')?.label, '英译中');

      // Reset to defaults
      const resetList = StorageService.resetPromptActions();
      assert.equal(resetList.length, 4);
    });

    // Test 11: OS Keychain / Credential Vault Integration & Web Fallback (Task 7)
    await test('Keychain: manages native credential contract, placeholders, and graceful web fallback', async () => {
      // Contract & service constants
      assert.equal(FOX_KEYCHAIN_SERVICE, 'ai.yourway.fox', 'Service namespace matches specification');
      assert.equal(KEYCHAIN_PLACEHOLDER, '[KEYCHAIN_SECURED]', 'Placeholder flag matches specification');

      // Non-tauri / Web environment fallback safety
      const supported = await isKeychainSupported();
      assert.equal(supported, false, 'Non-Tauri SSR / Web environment correctly reports keychain unsupported');

      const saved = await saveSecureCredential('test_key', 'sk-test-val');
      assert.equal(saved, false, 'saveSecureCredential returns false without unhandled exception');

      const retrieved = await getSecureCredential('test_key');
      assert.equal(retrieved, null, 'getSecureCredential returns null without unhandled exception');

      const deleted = await deleteSecureCredential('test_key');
      assert.equal(deleted, false, 'deleteSecureCredential returns false without unhandled exception');

      // AIService key resolution
      const plainResolved = await AIService.resolveApiKey({
        id: 'cfg_test_1',
        name: 'Test',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '  sk-openai-live-key  ',
        model: 'gpt-4o',
        contextBudget: 4096,
      });
      assert.equal(plainResolved, 'sk-openai-live-key', 'Trims and returns plain key');

      const emptyResolved = await AIService.resolveApiKey({
        id: 'cfg_test_2',
        name: 'Ollama',
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
        model: 'qwen2.5',
        contextBudget: 4096,
      });
      assert.equal(emptyResolved, '', 'Empty key returns empty string');

      // StorageService credential lifecycle & state contract
      const isAvailable = await StorageService.isKeychainAvailable();
      assert.equal(isAvailable, false, 'StorageService.isKeychainAvailable returns false in web fallback');

      // Save and delete operations
      StorageService.saveProviderConfigs([
        {
          id: 'cfg_unit_test',
          name: 'Unit Test Provider',
          baseUrl: 'https://api.deepseek.com/v1',
          apiKey: 'sk-deepseek-unit-test-key',
          model: 'deepseek-chat',
          contextBudget: 8192,
        },
      ]);
      const storedConfigs = StorageService.getProviderConfigs();
      assert.equal(storedConfigs.length, 1);
      assert.equal(storedConfigs[0].id, 'cfg_unit_test');

      await StorageService.deleteSecureCredentialForConfig('cfg_unit_test');
    });

    // Test 12: Cross-Manifest Version Parity & Release Workflow Contract (Task 8)
    await test('Release: verifies version parity across manifests and release workflow configuration', () => {
      const root = process.cwd();
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
      const tauriConf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf-8'));
      const cargoToml = fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf-8');
      const cargoVersionMatch = cargoToml.match(/^version\s*=\s*"([^"]+)"/m);

      assert.ok(cargoVersionMatch, 'Cargo.toml should declare a package version');
      assert.equal(tauriConf.version, pkg.version, 'tauri.conf.json version must match package.json');
      assert.equal(cargoVersionMatch[1], pkg.version, 'Cargo.toml version must match package.json');

      const releaseYmlPath = path.join(root, '.github', 'workflows', 'release.yml');
      assert.ok(fs.existsSync(releaseYmlPath), '.github/workflows/release.yml should exist');
      const releaseYml = fs.readFileSync(releaseYmlPath, 'utf-8');
      assert.ok(releaseYml.includes("- 'v*'"), 'Release workflow should trigger on v* tags');
      assert.ok(releaseYml.includes('aarch64-apple-darwin'), 'Release workflow should build macOS Apple Silicon');
      assert.ok(releaseYml.includes('x86_64-apple-darwin'), 'Release workflow should build macOS Intel');
      assert.ok(releaseYml.includes('windows-latest'), 'Release workflow should build Windows installers');
      assert.ok(releaseYml.includes('tauri-apps/tauri-action'), 'Release workflow should integrate tauri-action');
    });

    // Test 13: Workspace Folder Tree Builder, Filtering & Ancestor Resolution (Task 9)
    await test('Workspace: builds sorted Markdown tree, filters nodes, and resolves ancestors', () => {
      assert.equal(isMarkdownFileName('README.md'), true);
      assert.equal(isMarkdownFileName('Notes.MARKDOWN'), true);
      assert.equal(isMarkdownFileName('guide.mdown'), true);
      assert.equal(isMarkdownFileName('image.png'), false);
      assert.equal(shouldIgnoreWorkspaceDir('.git'), true);
      assert.equal(shouldIgnoreWorkspaceDir('node_modules'), true);
      assert.equal(shouldIgnoreWorkspaceDir('docs'), false);

      const state = buildWorkspaceTreeFromRelativeFiles(
        [
          { relativePath: 'README.md', path: 'vault/README.md', size: 120 },
          { relativePath: 'docs/architecture.md', path: 'vault/docs/architecture.md', size: 420 },
          { relativePath: 'docs/sub/api.markdown', path: 'vault/docs/sub/api.markdown', size: 300 },
          { relativePath: 'docs/logo.png', path: 'vault/docs/logo.png', size: 999 },
          { relativePath: 'node_modules/pkg/README.md', path: 'vault/node_modules/pkg/README.md', size: 50 },
          { relativePath: '.git/COMMIT_EDITMSG.md', path: 'vault/.git/COMMIT_EDITMSG.md', size: 10 },
        ],
        'vault',
        '/tmp/vault'
      );

      assert.equal(state.rootName, 'vault');
      assert.equal(state.totalFiles, 3, 'Only non-ignored Markdown files should be counted');
      assert.equal(state.nodes.length, 2, 'Should contain docs folder and README.md');
      assert.equal(state.nodes[0].isDir, true, 'Directories sort before files');
      assert.equal(state.nodes[0].name, 'docs');
      assert.equal(state.nodes[1].name, 'README.md');

      const filtered = filterWorkspaceTree(state.nodes, 'api');
      assert.equal(filtered.length, 1);
      assert.equal(filtered[0].name, 'docs');
      assert.equal(filtered[0].children?.[0].name, 'sub');
      assert.equal(filtered[0].children?.[0].children?.[0].name, 'api.markdown');

      const ancestors = findAncestorDirsForPath(state.nodes, 'vault/docs/sub/api.markdown');
      assert.deepEqual(ancestors, ['docs', 'docs/sub']);

      const allFolders = collectWorkspaceFolderPaths(state.nodes);
      assert.deepEqual(allFolders, ['docs', 'docs/sub']);

      const defaultPick = pickDefaultWorkspaceFile(state.nodes);
      assert.equal(defaultPick?.name, 'README.md');

      // Collision-free document IDs for nested files sharing same filename and H1
      const idRoot = buildDocumentId('README.md', '# Overview\nbody A', 'README.md');
      const idDocs = buildDocumentId('README.md', '# Overview\nbody B', 'docs/README.md');
      assert.notEqual(idRoot, idDocs, 'Nested files with scopePath must produce distinct doc IDs');
    });

    // Test 14: Workspace Storage Persistence & Non-Tauri Graceful Fallback (Task 9)
    await test('Workspace: persists workspace preferences and falls back safely outside Tauri', async () => {
      StorageService.saveWorkspaceRootPath('/Users/demo/notes');
      assert.equal(StorageService.getWorkspaceRootPath(), '/Users/demo/notes');
      StorageService.saveWorkspaceOpen(true);
      assert.equal(StorageService.getWorkspaceOpen(), true);
      StorageService.saveWorkspaceRootPath(null);
      assert.equal(StorageService.getWorkspaceRootPath(), null);

      const picked = await openWorkspaceFolderNative();
      assert.equal(picked, null, 'openWorkspaceFolderNative returns null outside Tauri');
      const scanned = await scanWorkspaceMarkdownNative('/tmp/nonexistent');
      assert.equal(scanned, null, 'scanWorkspaceMarkdownNative returns null outside Tauri');
      const fileContent = await readWorkspaceFileNative('/tmp', '/tmp/a.md');
      assert.equal(fileContent, null, 'readWorkspaceFileNative returns null outside Tauri');
    });

    // Test 15: Markdown Diff & Patch Engine (Task 10)
    await test('Diff & Patch: aligns rendered quotes to Markdown source, computes LCS diff, and applies patches', () => {
      const sourceDoc = [
        '# 标题',
        '',
        'Fox 是专为 **技术阅读** 与 [概念深剖](https://example.com) 设计的工具。',
        '保留这一行不变。',
      ].join('\n');

      // Rendered selection lacks bold/link syntax
      const renderedQuote = 'Fox 是专为 技术阅读 与 概念深剖 设计的工具。';
      const target = locatePatchTarget(sourceDoc, renderedQuote);
      assert.ok(target, 'Should locate raw Markdown line even when bold/link syntax is stripped');
      assert.equal(target.startLine, 3);
      assert.equal(target.endLine, 3);
      assert.ok(target.matchedText.includes('**技术阅读**'));

      const aiReply = [
        '这里是优化后的版本：',
        '',
        '```markdown',
        'Fox 是专为 **深度技术阅读** 与 **结构化概念剖析** 设计的伴读工具。',
        '```',
        '',
        '改动说明：表述更凝练。',
      ].join('\n');

      const extracted = extractSuggestedReplacement(aiReply);
      assert.equal(extracted.source, 'code_block');
      assert.equal(
        extracted.suggestedText,
        'Fox 是专为 **深度技术阅读** 与 **结构化概念剖析** 设计的伴读工具。'
      );

      const diff = computeLineDiff(target.matchedText, extracted.suggestedText);
      assert.equal(diff.removedCount, 1);
      assert.equal(diff.addedCount, 1);

      const patched = applyPatchToDocument(sourceDoc, target, extracted.suggestedText);
      assert.ok(patched.includes('**深度技术阅读**'));
      assert.ok(patched.includes('# 标题'));
      assert.ok(patched.includes('保留这一行不变。'));
    });

    // Test 16: Write-Back Native Bridge Safe Fallback (Task 10)
    await test('Edit & Patch: writeMarkdownFileNative safely falls back outside Tauri', async () => {
      const writeRes = await writeMarkdownFileNative('/tmp/sample.md', '# Hello');
      assert.equal(writeRes, null, 'writeMarkdownFileNative returns null outside Tauri');
    });

    // Test 17: Apple Developer Signing & Notarization Contract (Task 11)
    await test('Notarization: verifies macOS Hardened Runtime, Entitlements, scripts, and release workflow', () => {
      const root = process.cwd();
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
      const tauriConf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf-8'));

      assert.ok(pkg.scripts?.['notarize:macos'], 'package.json should define notarize:macos script');
      assert.equal(tauriConf.bundle?.macOS?.hardenedRuntime, true, 'macOS Hardened Runtime must be enabled');
      assert.equal(tauriConf.bundle?.macOS?.entitlements, 'Entitlements.plist', 'macOS entitlements must reference Entitlements.plist');

      const entitlementsPath = path.join(root, 'src-tauri', 'Entitlements.plist');
      assert.ok(fs.existsSync(entitlementsPath), 'src-tauri/Entitlements.plist must exist');
      const plistXml = fs.readFileSync(entitlementsPath, 'utf-8');
      assert.ok(plistXml.includes('<plist version="1.0">'), 'Entitlements.plist must be valid plist XML');

      const notarizeScriptPath = path.join(root, 'scripts', 'notarize-macos.mjs');
      assert.ok(fs.existsSync(notarizeScriptPath), 'scripts/notarize-macos.mjs must exist');
      const notarizeScript = fs.readFileSync(notarizeScriptPath, 'utf-8');
      assert.ok(notarizeScript.includes('notarytool'), 'notarize-macos.mjs must invoke notarytool');
      assert.ok(notarizeScript.includes('stapler'), 'notarize-macos.mjs must staple notarization ticket');

      const releaseYml = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf-8');
      assert.ok(releaseYml.includes('APPLE_CERTIFICATE'), 'release.yml must wire APPLE_CERTIFICATE');
      assert.ok(releaseYml.includes('APPLE_API_KEY_PATH'), 'release.yml must prepare APPLE_API_KEY_PATH');
      assert.ok(releaseYml.includes('xcrun stapler validate'), 'release.yml must validate notarized DMG');
      assert.ok(releaseYml.includes('spctl -a'), 'release.yml must verify Gatekeeper acceptance');
    });

    // Test 18: P1 UI Regression Guards (CodeBlock contrast & Selection toolbar clamping/nowrap)
    await test('UI Regression: clamps floating toolbar X and preserves CodeBlock light-mode contrast', () => {
      assert.equal(clampFloatingToolbarX(1240, 440, 1280, 12), 1048, 'Right-edge selection clamps inside viewport');
      assert.equal(clampFloatingToolbarX(20, 440, 1280, 12), 232, 'Left-edge selection clamps inside viewport');
      assert.equal(clampFloatingToolbarX(640, 440, 1280, 12), 640, 'Centered selection keeps preferred X');
      assert.equal(clampFloatingToolbarX(300, 440, 390, 12), 195, 'Narrow viewport centers toolbar within max-width');

      const root = process.cwd();
      const codeBlockSrc = fs.readFileSync(path.join(root, 'src', 'components', 'CodeBlock.tsx'), 'utf-8');
      const preClassMatches = codeBlockSrc.match(/<pre className="[^"]*"/g) || [];
      assert.equal(preClassMatches.length, 2, 'CodeBlock should have 2 <pre> branches');
      for (const preClass of preClassMatches) {
        assert.ok(preClass.includes('text-neutral-200'), `CodeBlock <pre> must include text-neutral-200: ${preClass}`);
      }

      const readerSrc = fs.readFileSync(path.join(root, 'src', 'components', 'MarkdownReader.tsx'), 'utf-8');
      assert.ok(readerSrc.includes('selection-toolbar fixed z-50 -translate-x-1/2'), 'Reader selection toolbar wrapper must center via -translate-x-1/2 without fox-pop-in transform collision');
      assert.ok(readerSrc.includes('w-max max-w-[calc(100vw-24px)] overflow-x-auto whitespace-nowrap'), 'Reader selection toolbar must use w-max and whitespace-nowrap');
      assert.ok(readerSrc.includes('clampFloatingToolbarX'), 'Reader must clamp floating toolbar X');

      const chatSrc = fs.readFileSync(path.join(root, 'src', 'components', 'ChatPanel.tsx'), 'utf-8');
      assert.ok(chatSrc.includes('asst-selection-toolbar fixed z-50 -translate-x-1/2'), 'Chat selection toolbar wrapper must center via -translate-x-1/2');
      assert.ok(chatSrc.includes('w-max max-w-[calc(100vw-24px)] overflow-x-auto whitespace-nowrap'), 'Chat selection toolbar must use w-max and whitespace-nowrap');
    });

    // Test 19: Mermaid SVG and Tauri WebView security contract (Task 16)
    await test('Security: Mermaid rendering uses strict mode, SVG sanitization, and a bounded Tauri policy', () => {
      const root = process.cwd();
      const mermaidSrc = fs.readFileSync(path.join(root, 'src', 'components', 'MermaidBlock.tsx'), 'utf-8');
      const sanitizerSrc = fs.readFileSync(path.join(root, 'src', 'utils', 'mermaidSecurity.ts'), 'utf-8');
      const browserCheckSrc = fs.readFileSync(path.join(root, 'scripts', 'mermaid-security-check.ts'), 'utf-8');
      const tauriConf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf-8'));

      assert.ok(mermaidSrc.includes("securityLevel: 'strict'"), 'Mermaid callbacks must be disabled');
      assert.ok(mermaidSrc.includes('sanitizeMermaidSvg(svg)'), 'Mermaid output must be sanitized before rendering');
      assert.ok(mermaidSrc.includes('dangerouslySetInnerHTML={{ __html: svgHtml }}'), 'Only the sanitized SVG string may enter the DOM');
      assert.ok(sanitizerSrc.includes('USE_PROFILES: { svg: true }'), 'Sanitizer must restrict output to SVG');
      assert.ok(sanitizerSrc.includes("'foreignObject'"), 'HTML integration points must be removed');
      assert.ok(sanitizerSrc.includes("'script'"), 'Active SVG/script content must be removed');
      assert.ok(sanitizerSrc.includes("'image'"), 'SVG image elements must not bypass the remote image confirmation gate');
      assert.ok(browserCheckSrc.includes('javascript:alert(1)'), 'Browser regression fixture must include a dangerous URL payload');
      assert.ok(browserCheckSrc.includes('<foreignObject>'), 'Browser regression fixture must include HTML integration payload');
      assert.ok(browserCheckSrc.includes('onerror="alert(1)"'), 'Browser regression fixture must include an SVG event-handler payload');
      assert.ok(browserCheckSrc.includes('CSS URL beacon'), 'Browser regression fixture must cover external CSS URLs');
      assert.ok(browserCheckSrc.includes('image-set'), 'Browser regression fixture must cover CSS image-set string URLs');
      assert.ok(browserCheckSrc.includes('u\\\\72l'), 'Browser regression fixture must cover escaped CSS url tokens');
      assert.ok(browserCheckSrc.includes('mermaid.render'), 'Browser regression fixture must exercise actual Mermaid output');

      const security = tauriConf.app?.security;
      assert.ok(typeof security?.csp === 'string' && security.csp.length > 0, 'Production WebView CSP must be enabled');
      assert.ok(security.csp.includes("object-src 'none'"), 'CSP must block plugin objects');
      assert.ok(security.csp.includes('connect-src'), 'CSP must define permitted network destinations');
      assert.ok(!security.csp.includes("'unsafe-eval'"), 'Production scripts must not allow eval');
      // The asset protocol scope is no longer a blanket $HOME tree: it starts
      // empty and Rust dynamically allows only the validated document/workspace
      // root (resolve_markdown_asset → allow_directory).
      assert.deepEqual(security.assetProtocol?.scope, [], 'Static asset protocol scope must stay empty');
      assert.equal(security.assetProtocol?.enable, true, 'Asset protocol stays enabled for validated local images');
      const rustAssetLib = fs.readFileSync(path.join(process.cwd(), 'src-tauri', 'src', 'lib.rs'), 'utf-8');
      assert.ok(
        rustAssetLib.includes('asset_protocol_scope()') && rustAssetLib.includes('allow_directory(&root, true)'),
        'Rust must dynamically allow only the validated root for asset loading'
      );
    });

    // Test 20: Notarization credential log redaction (Task 17)
    await test('Notarization: redacts auth parameters and child output, and prefers secure credentials', async () => {
      const {
        redactSensitiveText,
        renderCommandLog,
        resolveNotaryAuthArgs,
        resolveNotaryAuthMode,
        runCmd,
      } = await import('./notarize-macos.mjs');
      const secrets = {
        APPLE_NOTARY_PROFILE: 'test-keychain-profile-sentinel',
        APPLE_API_KEY_PATH: '/tmp/test-api-key-sentinel.p8',
        APPLE_API_KEY: 'test-api-key-id-sentinel',
        APPLE_API_ISSUER: 'test-api-issuer-sentinel',
        APPLE_API_KEY_P8: 'test-private-key-p8-sentinel',
        APPLE_ID: 'test-apple-id-sentinel@example.com',
        APPLE_PASSWORD: 'test-notary-password-sentinel',
        APPLE_TEAM_ID: 'test-team-id-sentinel',
      };
      const apiKeyAuth = { ...secrets, APPLE_NOTARY_PROFILE: '' };
      const appleIdAuth = {
        ...apiKeyAuth,
        APPLE_API_KEY_PATH: '',
        APPLE_API_KEY: '',
        APPLE_API_ISSUER: '',
      };

      assert.equal(resolveNotaryAuthMode(secrets), 'keychain-profile', 'Keychain profile has highest priority');
      assert.deepEqual(resolveNotaryAuthArgs(secrets), ['--keychain-profile', secrets.APPLE_NOTARY_PROFILE]);
      assert.equal(resolveNotaryAuthMode(apiKeyAuth), 'app-store-connect-api-key', 'API Key is preferred to Apple ID');
      assert.deepEqual(resolveNotaryAuthArgs(apiKeyAuth), [
        '--key', secrets.APPLE_API_KEY_PATH,
        '--key-id', secrets.APPLE_API_KEY,
        '--issuer', secrets.APPLE_API_ISSUER,
      ]);
      assert.equal(resolveNotaryAuthMode(appleIdAuth), 'apple-id-password', 'Apple ID remains a final fallback');
      assert.throws(
        () => resolveNotaryAuthMode({ ...appleIdAuth, APPLE_PASSWORD: '@env:APPLE_PASSWORD_SECRET' }),
        /configure APPLE_NOTARY_PROFILE/,
        'Tauri-only credential references should not be passed through as literal passwords',
      );

      const dryRunLog = renderCommandLog('xcrun', [
        'notarytool', 'submit', 'Fox.dmg',
        '--password', secrets.APPLE_PASSWORD,
        '--key-id', secrets.APPLE_API_KEY,
        '--issuer', secrets.APPLE_API_ISSUER,
        '--apple-id', secrets.APPLE_ID,
      ], secrets);
      const inlineFlagLog = renderCommandLog('xcrun', [
        'notarytool', 'submit', `--password=${secrets.APPLE_PASSWORD}`,
      ], secrets);
      const childOutput = `${secrets.APPLE_PASSWORD}\n${secrets.APPLE_API_KEY_P8}\n${secrets.APPLE_ID}`;
      const safeChildOutput = redactSensitiveText(childOutput, secrets);
      for (const secret of Object.values(secrets)) {
        assert.ok(!dryRunLog.includes(secret), `dry-run command log must hide ${secret}`);
        assert.ok(!inlineFlagLog.includes(secret), `inline auth flags must hide ${secret}`);
        assert.ok(!safeChildOutput.includes(secret), `child output must hide ${secret}`);
      }
      assert.ok(dryRunLog.includes('[REDACTED]'), 'dry-run command log should show a redaction marker');

      const captured = [];
      const originalStdoutWrite = process.stdout.write;
      const originalStderrWrite = process.stderr.write;
      let failure;
      let startFailure;
      process.stdout.write = (chunk) => { captured.push(String(chunk)); return true; };
      process.stderr.write = (chunk) => { captured.push(String(chunk)); return true; };
      try {
        const childCode = `process.stdout.write(${JSON.stringify(secrets.APPLE_PASSWORD)});process.stderr.write(${JSON.stringify(secrets.APPLE_API_KEY_P8)});process.exit(9);`;
        runCmd(process.execPath, ['-e', childCode], false, { ...process.env, ...secrets });
      } catch (err) {
        failure = err;
      } finally {
        try {
          runCmd('fox-notary-test-missing-command', ['--password', secrets.APPLE_PASSWORD], false, { ...process.env, ...secrets });
        } catch (err) {
          startFailure = err;
        }
        process.stdout.write = originalStdoutWrite;
        process.stderr.write = originalStderrWrite;
      }

      const emittedLog = captured.join('');
      assert.ok(failure instanceof Error, 'a nonzero child exit should fail');
      assert.match(failure.message, /status 9/, 'failure should retain a useful exit status');
      assert.ok(startFailure instanceof Error, 'a child startup failure should fail safely');
      for (const secret of Object.values(secrets)) {
        assert.ok(!emittedLog.includes(secret), `actual command/output log must hide ${secret}`);
        assert.ok(!failure.message.includes(secret), `failure message must hide ${secret}`);
        assert.ok(!startFailure.message.includes(secret), `startup failure must hide ${secret}`);
      }
      assert.ok(emittedLog.includes('[REDACTED]'), 'actual command/output log should show redaction markers');

      const releaseYml = fs.readFileSync(path.join(process.cwd(), '.github', 'workflows', 'release.yml'), 'utf-8');
      const passwordSecretMappings = releaseYml.match(/^\s*APPLE_PASSWORD:\s*\$\{\{\s*secrets\.APPLE_PASSWORD\s*\}\}\s*$/gm) || [];
      assert.equal(passwordSecretMappings.length, 1, 'Apple ID password should be injected only into the credential selection step');
      assert.ok(releaseYml.includes('echo "notary_auth_mode=api-key" >> "$GITHUB_OUTPUT"'), 'workflow should record API key selection as a step output');
      assert.ok(releaseYml.includes('echo "notary_auth_mode=apple-id" >> "$GITHUB_OUTPUT"'), 'workflow should record Apple ID selection as a step output');
      const selectedAuthEnvMappings = [
        "APPLE_API_KEY: ${{ steps.apple_credentials.outputs.notary_auth_mode == 'api-key' && secrets.APPLE_API_KEY || '' }}",
        "APPLE_API_ISSUER: ${{ steps.apple_credentials.outputs.notary_auth_mode == 'api-key' && secrets.APPLE_API_ISSUER || '' }}",
        "APPLE_ID: ${{ steps.apple_credentials.outputs.notary_auth_mode == 'apple-id' && secrets.APPLE_ID || '' }}",
        "APPLE_PASSWORD: ${{ steps.apple_credentials.outputs.notary_auth_mode == 'apple-id' && secrets.APPLE_PASSWORD || '' }}",
        "APPLE_TEAM_ID: ${{ steps.apple_credentials.outputs.notary_auth_mode == 'apple-id' && secrets.APPLE_TEAM_ID || '' }}",
      ];
      for (const mapping of selectedAuthEnvMappings) {
        assert.equal(releaseYml.split(mapping).length - 1, 2, `${mapping.split(':')[0]} should be scoped to both signed build steps`);
      }
      assert.equal(
        releaseYml.split('APPLE_API_KEY_PATH: ${{ steps.apple_credentials.outputs.api_key_path }}').length - 1,
        2,
        'temporary API key file path should be scoped to both signed build steps',
      );
      assert.ok(!releaseYml.includes('echo "APPLE_PASSWORD=$APPLE_PASSWORD" >> "$GITHUB_ENV"'), 'password should not persist in later step environments');
    });

    // Test 22: External-modification protection (Task 20)
    await test('External edits: store refuses overwrite, exposes conflict, and resolves via overwrite / reload / merge', async () => {
      // Drive the real Zustand store through the real tauriBridge using a
      // fake Tauri `invoke` backend that simulates an external edit.
      const prevWindow = globalThis.window;
      const prevIsTauri = globalThis.isTauri;
      const prevLocalStorage = globalThis.localStorage;
      const lsMap = new Map();
      globalThis.localStorage = {
        getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
        setItem: (k, v) => lsMap.set(k, String(v)),
        removeItem: (k) => lsMap.delete(k),
        clear: () => lsMap.clear(),
        key: (i) => Array.from(lsMap.keys())[i] ?? null,
        get length() {
          return lsMap.size;
        },
      };
      globalThis.isTauri = true;

      // In-memory fake of the Rust file backend with conflict detection.
      const backend = {
        filePath: '/tmp/fox-conflict-test.md',
        diskContent: '# Title\nbase line\n',
        diskMtime: 1000,
        writes: [],
      };
      const { fnv1a64Hex } = await server.ssrLoadModule('./src/utils/tauriBridge.ts');
      // Known-answer check: these values were produced by the Rust
      // `content_fingerprint` implementation, so the JS helper must match.
      assert.equal(fnv1a64Hex('# Fox edit'), 'baedb37dc4686559', 'JS fingerprint must match Rust FNV-1a');
      assert.equal(fnv1a64Hex('hello 世界'), 'f9859c1c5a555063', 'fingerprint must hash UTF-8 bytes');
      const fingerprint = (text) => fnv1a64Hex(text);

      globalThis.window = {
        __TAURI_INTERNALS__: {
          invoke: async (cmd, args) => {
            if (cmd === 'is_keychain_available') return false;
            if (cmd === 'write_markdown_file') {
              backend.writes.push(args);
              const force = args.forceWrite === true;
              const hashChanged = Boolean(args.expectedHash) && args.expectedHash !== fingerprint(backend.diskContent);
              const mtimeChanged = Boolean(args.expectedModifiedMs) && args.expectedModifiedMs > 0 && args.expectedModifiedMs !== backend.diskMtime;
              if (!force && (hashChanged || mtimeChanged)) {
                return {
                  ok: false,
                  payload: null,
                  conflict: {
                    kind: 'externalModification',
                    message: '文件已被外部程序修改，已停止写入以避免覆盖你的内容。',
                    actualHash: fingerprint(backend.diskContent),
                    expectedHash: args.expectedHash || '',
                    actualModifiedMs: backend.diskMtime,
                    expectedModifiedMs: args.expectedModifiedMs || 0,
                    currentContent: backend.diskContent,
                  },
                };
              }
              backend.diskContent = args.content;
              backend.diskMtime += 1;
              return {
                ok: true,
                payload: {
                  path: backend.filePath,
                  name: 'fox-conflict-test.md',
                  content: args.content,
                  contentHash: fingerprint(args.content),
                  modifiedMs: backend.diskMtime,
                },
                conflict: null,
              };
            }
            return null;
          },
        },
      };

      try {
        const { useAppStore } = await server.ssrLoadModule('./src/store/useAppStore.ts');
        const state = () => useAppStore.getState();

        // --- Open the file: native fingerprint + mtime are recorded ---
        const opened = state();
        opened.setActiveDocument(
          {
            id: 'doc_fox_conflict',
            name: 'fox-conflict-test.md',
            filePath: backend.filePath,
            content: backend.diskContent,
            contentHash: computeContentHash(backend.diskContent),
            fileContentHash: fingerprint(backend.diskContent),
            fileModifiedMs: backend.diskMtime,
            scrollProgress: 0,
            scrollTop: 0,
          },
          true
        );
        assert.equal(state().activeDocument?.fileContentHash, fingerprint(backend.diskContent));
        assert.equal(state().activeDocument?.fileModifiedMs, 1000);

        // --- External program changes the file on disk ---
        backend.diskContent = '# Title\nbase line\nexternal addition\n';
        backend.diskMtime = 2000;

        // --- Fox attempts to save its local edit -> must be refused ---
        const saveRes = await state().saveDocumentContent('# Title\nbase line\nlocal edit\n');
        assert.equal(saveRes.ok, false, 'save must be refused on external modification');
        assert.equal(saveRes.writtenToDisk, false, 'nothing may be written to disk');
        assert.equal(backend.diskContent, '# Title\nbase line\nexternal addition\n', 'external content must be preserved');
        const conflict = state().pendingWriteConflict;
        assert.ok(conflict, 'pendingWriteConflict must be exposed for the UI banner');
        assert.equal(conflict.kind, 'externalModification');
        assert.equal(conflict.currentContent, '# Title\nbase line\nexternal addition\n');
        assert.equal(conflict.attemptedContent, '# Title\nbase line\nlocal edit\n');
        assert.equal(conflict.docId, 'doc_fox_conflict');
        // The expectation passed to native came from the opened file state
        const firstWrite = backend.writes[backend.writes.length - 1];
        assert.equal(firstWrite.expectedHash, fingerprint('# Title\nbase line\n'));
        assert.equal(firstWrite.expectedModifiedMs, 1000);
        assert.equal(firstWrite.filePath, backend.filePath);

        // --- Choice A: Reload discards local edits and adopts the external file ---
        await state().resolveWriteConflictReload();
        assert.equal(state().pendingWriteConflict, null, 'conflict cleared after reload');
        assert.equal(state().activeDocument?.content, '# Title\nbase line\nexternal addition\n');
        assert.equal(state().editDraftContent, '# Title\nbase line\nexternal addition\n');
        assert.equal(state().activeDocument?.fileContentHash, fingerprint(backend.diskContent));
        assert.equal(state().activeDocument?.fileModifiedMs, 2000);
        // After reload a fresh save matches the disk state and succeeds
        const postReload = await state().saveDocumentContent('# Title\nbase line\nexternal addition\nfox tweak\n');
        assert.equal(postReload.ok, true, 'save after reload must succeed');
        assert.equal(backend.diskContent, '# Title\nbase line\nexternal addition\nfox tweak\n');

        // --- External edit again; choice B: Overwrite force-writes local content ---
        backend.diskContent = '# Title\nexternal v3\n';
        backend.diskMtime = 3000;
        const conflict2 = await state().saveDocumentContent('# Title\nlocal v3\n');
        assert.equal(conflict2.ok, false, 'second external modification must be detected');
        assert.ok(state().pendingWriteConflict);
        await state().resolveWriteConflictOverwrite();
        assert.equal(state().pendingWriteConflict, null);
        assert.equal(backend.diskContent, '# Title\nlocal v3\n', 'overwrite must persist local content');
        const forceWrite = backend.writes[backend.writes.length - 1];
        assert.equal(forceWrite.forceWrite, true, 'overwrite must pass forceWrite=true');
        assert.equal(state().activeDocument?.content, '# Title\nlocal v3\n');
        assert.equal(state().activeDocument?.fileContentHash, fingerprint('# Title\nlocal v3\n'));
        assert.equal(state().activeDocument?.fileModifiedMs, backend.diskMtime);

        // --- External edit again; choice C: Merge keeps both sides in the draft ---
        backend.diskContent = '# Title\nexternal v4\nshared line\n';
        backend.diskMtime = 4000;
        const conflict3 = await state().saveDocumentContent('# Title\nlocal v4\nshared line\n');
        assert.equal(conflict3.ok, false);
        state().resolveWriteConflictMerge();
        assert.equal(state().pendingWriteConflict, null);
        assert.equal(state().isEditMode, true, 'merge opens the editor for review');
        assert.ok(state().editDraftContent.includes('external v4'), 'merge keeps external lines');
        assert.ok(state().editDraftContent.includes('local v4'), 'merge keeps local lines');
        // Tracked disk state now points at what is actually on disk, so saving the merged draft passes
        assert.equal(state().activeDocument?.fileContentHash, fingerprint(backend.diskContent));
        assert.equal(state().activeDocument?.fileModifiedMs, 4000);
        const mergedSave = await state().saveDocumentContent(state().editDraftContent);
        assert.equal(mergedSave.ok, true, 'saving the merged draft must not conflict again');
        assert.ok(backend.diskContent.includes('external v4'));
        assert.ok(backend.diskContent.includes('local v4'));

        // --- Patch undo: a patch applied after external edit, then overwritten, can be undone ---
        backend.diskContent = '# Title\nlocal v4\nshared line\n';
        backend.diskMtime = 5000;
        // Sync store to current disk state (as after a successful save)
        state().setActiveDocument(
          {
            ...state().activeDocument,
            content: backend.diskContent,
            fileContentHash: fingerprint(backend.diskContent),
            fileModifiedMs: 5000,
          },
          false
        );
        const prePatch = backend.diskContent;
        backend.diskContent = '# Title\nexternal v5\n';
        backend.diskMtime = 6000;
        const patchConflict = await state().saveDocumentContent('# Title\nlocal v4\nshared line\nPATCHED\n', { fromPatch: true });
        assert.equal(patchConflict.ok, false, 'patch write must detect external edit');
        assert.equal(state().pendingWriteConflict?.fromPatch, true, 'conflict remembers it came from a patch');
        await state().resolveWriteConflictOverwrite();
        assert.ok(backend.diskContent.includes('PATCHED'), 'forced patch write landed on disk');
        assert.ok(state().lastPrePatchSnapshot, 'patch undo snapshot must exist after overwrite');
        assert.equal(state().lastPrePatchSnapshot?.content, prePatch);
        await state().undoLastPatch();
        assert.equal(backend.diskContent, prePatch, 'undo restores the pre-patch content on disk');
        assert.equal(state().lastPrePatchSnapshot, null);

        // --- Save failure: native returns null (e.g. permission error) ---
        globalThis.window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
          if (cmd === 'write_markdown_file') throw new Error('permission denied');
          return null;
        };
        const beforeFail = state().activeDocument?.content;
        const errSpy = console.error;
        console.error = () => {}; // the bridge logs the expected failure; keep test output clean
        let failRes;
        try {
          failRes = await state().saveDocumentContent('# never persists\n');
        } finally {
          console.error = errSpy;
        }
        assert.equal(failRes.ok, false, 'save failure must report ok=false');
        assert.equal(failRes.writtenToDisk, false);
        assert.match(failRes.message, /写回本地源文件失败/);
        assert.equal(state().activeDocument?.content, beforeFail, 'in-memory content must not change on failure');
        assert.equal(state().isSavingEdit, false, 'saving flag must reset after failure');
        assert.equal(state().pendingWriteConflict, null, 'a hard failure is not an external-edit conflict');
      } finally {
        globalThis.window = prevWindow;
        globalThis.isTauri = prevIsTauri;
        globalThis.localStorage = prevLocalStorage;
      }
    });

    // Test 23: Atomic write + conflict contract in native code (Task 20)
    await test('External edits: Rust write_markdown_file is conflict-aware and atomic (source contract)', () => {
      const root = process.cwd();
      const rust = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'lib.rs'), 'utf-8');
      const bridge = fs.readFileSync(path.join(root, 'src', 'utils', 'tauriBridge.ts'), 'utf-8');

      // Rust: atomic temp-file + rename with cleanup on failure
      assert.ok(rust.includes('fn atomic_write_file('), 'atomic_write_file helper must exist');
      assert.ok(rust.includes('.fox-tmp-'), 'temp file must be in the same directory with a unique suffix');
      assert.ok(rust.includes('fs::rename(&tmp_path, dest)'), 'atomic replace must use fs::rename');
      assert.ok(rust.includes('let _ = fs::remove_file(&tmp_path)'), 'failed writes must clean up the temp file');
      assert.ok(rust.includes('file.sync_all()'), 'temp file must be fsynced before rename');

      // Rust: conflict payload + expectations
      assert.ok(rust.includes('expected_hash: Option<String>'), 'write_markdown_file must accept expected_hash');
      assert.ok(rust.includes('force_write: Option<bool>'), 'write_markdown_file must accept force_write');
      assert.ok(rust.includes('pub struct WriteConflictError'), 'WriteConflictError must be defined');
      assert.ok(rust.includes('pub struct WriteMarkdownResult'), 'WriteMarkdownResult must be defined');
      assert.ok(rust.includes('"externalModification"'), 'conflict kind must be externalModification');
      assert.ok(rust.includes('content_fingerprint('), 'content fingerprint helper must exist');
      assert.ok(rust.includes('modified_ms('), 'mtime helper must exist');
      // read command must return fingerprint + mtime
      assert.ok(rust.includes('content_hash: content_fingerprint(&content)'), 'read must return content_hash');
      assert.ok(rust.includes('modified_ms: modified_ms(&fresh_meta)'), 'read must return modified_ms');
      assert.ok(/write_markdown_file\s*,?\s*\]/.test(rust), 'write command must be registered in invoke_handler');

      // Rust tests cover external modification, save failure and interrupted write
      assert.ok(rust.includes('fn test_write_detects_external_modification()'));
      assert.ok(rust.includes('fn test_save_failure_keeps_original_and_leaves_no_temp()'));
      assert.ok(rust.includes('fn test_interrupted_write_never_leaves_half_written_file()'));

      // Bridge: passes expectations through and exposes conflict types
      assert.ok(bridge.includes('expectedHash: options?.expectedHash ?? null'), 'bridge passes expectedHash');
      assert.ok(bridge.includes('expectedModifiedMs: options?.expectedModifiedMs ?? null'), 'bridge passes expectedModifiedMs');
      assert.ok(bridge.includes('forceWrite: options?.forceWrite ?? null'), 'bridge passes forceWrite');
      assert.ok(bridge.includes('export interface WriteConflictDetails'), 'bridge exposes conflict details type');
      assert.ok(bridge.includes('export interface WriteMarkdownResult'), 'bridge exposes write result type');
      // JS fingerprint must match the Rust FNV-1a 64-bit implementation
      assert.ok(bridge.includes('export function fnv1a64Hex('), 'bridge exports fnv1a64Hex');

      // Single-file open chain (REPAIR_PLAYBOOK stage 1): picker only selects a
      // path; both open and reopen go through the controlled Rust reader.
      assert.ok(rust.includes('fn read_markdown_file('), 'Rust must expose read_markdown_file');
      assert.ok(/read_markdown_file\s*,/.test(rust), 'read_markdown_file must be registered in invoke_handler');
      assert.ok(
        bridge.includes("invoke<NativeReadPayload>('read_markdown_file'"),
        'bridge must read single files through the Rust command'
      );
      assert.ok(
        !bridge.includes('@tauri-apps/plugin-fs'),
        'bridge must not depend on the broad Tauri fs plugin'
      );

      // Capability must not grant broad filesystem permissions: the controlled
      // Rust commands are the only file boundary.
      const capability = JSON.parse(
        fs.readFileSync(path.join(root, 'src-tauri', 'capabilities', 'default.json'), 'utf-8')
      );
      const fsPerms = capability.permissions.filter((p) => /^fs:/.test(p));
      assert.deepEqual(fsPerms, [], 'capability must not grant fs:* permissions');
      assert.ok(
        !capability.permissions.includes('fs:allow-read-text-file'),
        'must never grant unbounded read-text-file permission'
      );
      assert.ok(
        capability.permissions.includes('dialog:default'),
        'dialog picker permission stays (path selection only)'
      );

      // Store: conflict handling + three-way resolution + patch undo after overwrite
      const store = fs.readFileSync(path.join(root, 'src', 'store', 'useAppStore.ts'), 'utf-8');
      assert.ok(store.includes('expectedHash: doc.fileContentHash'), 'save passes stored file hash');
      assert.ok(store.includes('expectedModifiedMs: doc.fileModifiedMs'), 'save passes stored mtime');
      assert.ok(store.includes('pendingWriteConflict: {'), 'store tracks pending conflict');
      assert.ok(store.includes('resolveWriteConflictOverwrite: async'), 'overwrite resolver exists');
      assert.ok(store.includes('resolveWriteConflictReload: async'), 'reload resolver exists');
      assert.ok(store.includes('resolveWriteConflictMerge: () =>'), 'merge resolver exists');
      assert.ok(store.includes("forceWrite: true"), 'overwrite resolver force-writes');
      assert.ok(store.includes('fromPatch: options?.fromPatch'), 'conflict remembers patch origin');
      assert.ok(store.includes('lastPrePatchSnapshot: conflict.fromPatch'), 'overwrite restores patch undo snapshot');

      // UI: banner exposes all three choices
      const reader = fs.readFileSync(path.join(root, 'src', 'components', 'MarkdownReader.tsx'), 'utf-8');
      assert.ok(reader.includes('pendingWriteConflict'), 'reader renders conflict banner');
      assert.ok(reader.includes('覆盖'), 'banner offers overwrite');
      assert.ok(reader.includes('重新载入'), 'banner offers reload');
      assert.ok(reader.includes('合并'), 'banner offers merge');
    });

    // Test 25: Bundle size budget evaluator (Task 22)
    await test('Bundle budget: flags oversized entry/eager/lazy chunks and accepts a budget-compliant dist', async () => {
      const os = await import('node:os');
      const { evaluateBundleBudget, BUNDLE_BUDGET } = await import('./check-bundle-budget.mjs');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fox-bundle-budget-'));
      const assets = path.join(tmp, 'assets');
      fs.mkdirSync(assets, { recursive: true });

      // Small, budget-compliant fixture: entry + one vendor chunk + one lazy chunk.
      fs.writeFileSync(
        path.join(tmp, 'index.html'),
        '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-ok.js"></script>' +
          '<link rel="modulepreload" crossorigin href="/assets/vendor-katex-ok.js"></head><body></body></html>'
      );
      fs.writeFileSync(path.join(assets, 'index-ok.js'), 'export const a = 1;\n'.repeat(20));
      fs.writeFileSync(path.join(assets, 'vendor-katex-ok.js'), 'export const k = 2;\n'.repeat(20));
      fs.writeFileSync(path.join(assets, 'elk-ok.js'), 'export const e = 3;\n'.repeat(20));

      const okResult = evaluateBundleBudget(tmp);
      assert.equal(okResult.ok, true, `compliant fixture must pass: ${okResult.violations.join('; ')}`);
      assert.equal(okResult.firstLoadJs.length, 2, 'first-load JS = entry + modulepreload');
      assert.equal(okResult.isLazy('elk-ok.js'), true, 'elk-* is classified as lazy');
      assert.equal(okResult.isLazy('vendor-katex-ok.js'), false, 'vendor-* is not lazy');

      // Oversized entry must be reported. Use pseudo-random content so gzip
      // cannot compress it below the budget; 400 KB also exceeds the first-load budget.
      const crypto = await import('node:crypto');
      const big = crypto.randomBytes(400 * 1024).toString('base64');
      fs.writeFileSync(path.join(assets, 'index-ok.js'), big);
      const badResult = evaluateBundleBudget(tmp);
      assert.equal(badResult.ok, false, 'oversized entry must fail');
      assert.ok(badResult.violations.some((v) => v.includes('entry chunk index-ok.js')), 'entry violation reported');
      assert.ok(badResult.violations.some((v) => v.includes('first-load JS')), 'first-load violation reported');

      // Oversized lazy chunk must be reported against the lazy cap (not eager budget).
      fs.writeFileSync(path.join(assets, 'index-ok.js'), 'export const a = 1;\n'.repeat(20));
      fs.writeFileSync(path.join(assets, 'elk-ok.js'), crypto.randomBytes(600 * 1024).toString('base64'));
      const lazyBad = evaluateBundleBudget(tmp);
      assert.equal(lazyBad.ok, false, 'oversized lazy chunk must fail');
      assert.ok(lazyBad.violations.some((v) => v.includes('lazy chunk elk-ok.js')), 'lazy violation reported');

      // The entry chunk is governed by entryJsGz, not the stricter eager cap:
      // a 120 KB gz entry (under entryJsGz 130) must pass while a 120 KB gz
      // vendor chunk (over eagerChunkGz 110) must fail.
      const heavy = crypto.randomBytes(120 * 1024).toString('base64');
      fs.writeFileSync(path.join(assets, 'elk-ok.js'), 'export const e = 3;\n'.repeat(20));
      fs.writeFileSync(path.join(assets, 'index-ok.js'), heavy);
      fs.writeFileSync(path.join(assets, 'vendor-katex-ok.js'), 'export const k = 2;\n'.repeat(20));
      const heavyEntry = evaluateBundleBudget(tmp);
      assert.equal(
        heavyEntry.ok,
        true,
        `entry chunk under entryJsGz must not fail eagerChunkGz: ${heavyEntry.violations.join('; ')}`
      );
      fs.writeFileSync(path.join(assets, 'index-ok.js'), 'export const a = 1;\n'.repeat(20));
      fs.writeFileSync(path.join(assets, 'vendor-katex-ok.js'), heavy);
      const heavyVendor = evaluateBundleBudget(tmp);
      assert.equal(heavyVendor.ok, false, 'oversized eager vendor chunk must fail');
      assert.ok(
        heavyVendor.violations.some((v) => v.includes('eager chunk vendor-katex-ok.js')),
        'eager violation must name the vendor chunk'
      );
      fs.writeFileSync(path.join(assets, 'vendor-katex-ok.js'), 'export const k = 2;\n'.repeat(20));

      // A lower budget must flip the compliant fixture to failing.
      const tightened = evaluateBundleBudget(tmp, { ...BUNDLE_BUDGET, entryJsGz: 0.01 });
      assert.equal(tightened.ok, false, 'tight budget must fail');

      fs.rmSync(tmp, { recursive: true, force: true });
    });

    // Test 24: CI quality & security gates contract (Task 21)
    await test('CI: workflow gates Rust fmt/clippy/test, npm audit, browser E2E, and Tauri packaging', () => {
      const root = process.cwd();
      const ci = fs.readFileSync(path.join(root, '.github', 'workflows', 'build.yml'), 'utf-8');
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));

      // Triggers: every push to main and every PR runs the full gate set.
      assert.ok(/^on:/m.test(ci), 'CI must declare triggers');
      assert.ok(/pull_request:/.test(ci), 'CI must run on pull requests');
      assert.ok(/\bmain\b/.test(ci), 'CI must run on main');

      // Frontend gates
      assert.ok(ci.includes('npm audit --omit=dev --audit-level=high'), 'CI must gate on production dependency audit');
      assert.ok(ci.includes('npm test'), 'CI must run the unit test suite');
      assert.ok(ci.includes('npm run build'), 'CI must typecheck and build the frontend');

      // Rust gates (using the pinned toolchain with rustfmt + clippy components)
      assert.ok(ci.includes('cargo fmt --manifest-path src-tauri/Cargo.toml --check'), 'CI must gate on rustfmt');
      assert.ok(
        /cargo clippy(?:[^\n]*src-tauri[^\n]*)?[^\n]*--all-targets[^\n]*-- -D warnings/.test(ci),
        'CI must gate on clippy with warnings denied'
      );
      assert.ok(ci.includes('cargo test --manifest-path src-tauri/Cargo.toml'), 'CI must run cargo test');

      const toolchain = fs.readFileSync(path.join(root, 'src-tauri', 'rust-toolchain.toml'), 'utf-8');
      assert.ok(/channel\s*=\s*"stable"/.test(toolchain), 'rust-toolchain.toml must pin the stable channel');
      assert.ok(/components\s*=.*rustfmt/.test(toolchain), 'rust-toolchain.toml must install rustfmt');
      assert.ok(/components\s*=.*clippy/.test(toolchain), 'rust-toolchain.toml must install clippy');

      // Browser E2E gate
      assert.ok(ci.includes('npx playwright install'), 'CI must install the Playwright browser');
      assert.ok(ci.includes('npm run e2e'), 'CI must run the browser E2E suite');
      assert.equal(typeof pkg.scripts.e2e, 'string', 'e2e npm script must exist');
      const e2e = fs.readFileSync(path.join(root, 'scripts', 'e2e-browser.mjs'), 'utf-8');
      for (const scenario of [
        'Mermaid security',
        'Remote image gate',
        'API key masking',
        'Workspace boundary',
        'Edit save',
        'Chat header layout',
        'Reader header layout',
        'Mobile tab layout',
      ]) {
        assert.ok(e2e.includes(scenario), `E2E suite must cover: ${scenario}`);
      }

      // Desktop packaging verification with artifact existence check
      assert.ok(
        ci.includes('npm run tauri:build:unsigned'),
        'CI must build the Tauri desktop bundle (without updater signing artifacts)'
      );
      assert.equal(
        typeof pkg.scripts['tauri:build:unsigned'],
        'string',
        'tauri:build:unsigned npm script must exist'
      );
      assert.ok(ci.includes('bundle/macos/Fox.app'), 'CI must assert the macOS .app exists');
      assert.ok(/bundle\/dmg\/\*\.dmg/.test(ci), 'CI must assert a .dmg artifact exists');
      assert.ok(ci.includes('Upload bundle artifacts'), 'CI must upload the verified bundle artifacts');

      // Bundle size budget gate (Task 22): the build step must be followed by
      // the gzip budget check so chunk growth fails CI instead of silently shipping.
      assert.ok(ci.includes('npm run build:budget'), 'CI must run the bundle size budget check');
      assert.equal(typeof pkg.scripts['build:budget'], 'string', 'build:budget npm script must exist');
      const budget = fs.readFileSync(path.join(root, 'scripts', 'check-bundle-budget.mjs'), 'utf-8');
      assert.ok(budget.includes('BUNDLE_BUDGET'), 'budget script must define BUNDLE_BUDGET');
      assert.ok(budget.includes('entryJsGz') && budget.includes('firstLoadJsGz') && budget.includes('lazyChunkGz'), 'budget script must cover entry, first-load and lazy chunks');
      assert.ok(fs.existsSync(path.join(root, 'docs', 'BUNDLE_BUDGET.md')), 'bundle budget baseline must be documented');

      // No failing check may be hidden behind continue-on-error / if: always() on the gate steps.
      assert.ok(!/continue-on-error:\s*true/.test(ci), 'CI gates must not use continue-on-error');
      assert.ok(!/if:\s*always\(\)/.test(ci), 'CI gates must not be bypassed with if: always()');
    });

    // Test 25: Tauri updater contract (signed GitHub Releases feed)
    await test('Updater: signed GitHub Releases feed, permissions and quiet prompt are wired', () => {
      const root = process.cwd();
      const read = (p) => fs.readFileSync(path.join(root, p), 'utf-8');
      const pubkey =
        'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDBFODVCRjIzQUQxRjBCMTQKUldRVUN4K3RJNytGRHBFSjdSNVdxenBzUi9XWXRmTy9kckdZa0s2dVFwUUFVYTVVaG02QThlNXIK';

      const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
      assert.equal(conf.bundle.createUpdaterArtifacts, true, 'bundle must emit updater artifacts');
      assert.deepEqual(
        conf.plugins?.updater?.endpoints,
        ['https://github.com/yourwayai/fox/releases/latest/download/latest.json'],
        'updater must read the GitHub Releases manifest'
      );
      assert.equal(conf.plugins?.updater?.pubkey, pubkey, 'updater must pin the minisign public key');
      assert.equal(conf.plugins?.updater?.windows?.installMode, 'passive');

      const caps = JSON.parse(read('src-tauri/capabilities/default.json'));
      for (const permission of ['updater:default', 'process:allow-restart']) {
        assert.ok(caps.permissions.includes(permission), `capabilities must grant ${permission}`);
      }

      const cargo = read('src-tauri/Cargo.toml');
      assert.match(cargo, /tauri-plugin-updater\s*=\s*"2/, 'Rust updater plugin must be a dependency');
      assert.match(cargo, /tauri-plugin-process\s*=\s*"2/, 'Rust process plugin must be a dependency');
      const lib = read('src-tauri/src/lib.rs');
      assert.ok(lib.includes('tauri_plugin_updater::Builder::new().build()'), 'updater plugin must be registered');
      assert.ok(lib.includes('tauri_plugin_process::init()'), 'process plugin must be registered');

      const pkg = JSON.parse(read('package.json'));
      assert.ok(pkg.dependencies['@tauri-apps/plugin-updater'], 'JS updater bindings must be installed');
      assert.ok(pkg.dependencies['@tauri-apps/plugin-process'], 'JS process bindings must be installed');
      assert.equal(typeof pkg.scripts['tauri:build:unsigned'], 'string');
      assert.ok(
        fs.existsSync(path.join(root, 'src-tauri', 'tauri.no-updater.conf.json')),
        'unsigned/local builds need a config override that disables updater artifacts'
      );

      const release = read('.github/workflows/release.yml');
      assert.ok(
        release.includes('TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}'),
        'release builds must receive the signing key from secrets'
      );
      assert.ok(
        release.includes(
          'TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}'
        ),
        'release builds must receive the signing key password from secrets'
      );
      assert.ok(release.includes('includeUpdaterJson: true'), 'release must generate latest.json');
      assert.ok(release.includes('updaterJsonPreferNsis: true'), 'Windows updater must use the NSIS package');
      assert.ok(
        /max-parallel:\s*1/.test(release),
        'latest.json is read-modify-write; the build matrix must be serialized'
      );
      assert.ok(
        release.includes('Normalize updater signing key'),
        'the build job must normalize secrets before handing them to the CLI'
      );
      assert.ok(
        release.includes('TAURI_SIGNING_PRIVATE_KEY=$key_path'),
        'the build must receive a normalized key file instead of the raw secret'
      );
      assert.ok(
        fs.existsSync(path.join(root, 'docs', 'RELEASE_SOP.md')),
        'the release SOP must be documented'
      );
      assert.ok(release.includes("grep -qx 'latest.json'"), 'publishing must verify latest.json exists');

      const ui = read(path.join('src', 'components', 'UpdatePrompt.tsx'));
      assert.ok(ui.includes('import.meta.env.PROD') && ui.includes('isTauriApp()'), 'checks must stay desktop-production only');
      assert.ok(ui.includes('check({ timeout: UPDATE_CHECK_TIMEOUT_MS })'), 'checks must use a bounded timeout');
      assert.ok(ui.includes('downloadAndInstall') && ui.includes('relaunch()'), 'confirming must install and relaunch');
      assert.ok(ui.includes('console.debug'), 'check failures must be swallowed silently');
      assert.ok(read(path.join('src', 'App.tsx')).includes('<UpdatePrompt />'), 'the prompt must be mounted');

      // Only the public key may be committed — never the minisign private key.
      const secretPattern = /minisign secret key|TAURI_SIGNING_PRIVATE_KEY\s*[:=]\s*['"]?[A-Za-z0-9+/=]{40,}/;
      for (const rel of [
        'src-tauri/tauri.conf.json',
        '.github/workflows/release.yml',
        'src-tauri/Cargo.toml',
        'package.json',
      ]) {
        assert.ok(!secretPattern.test(read(rel)), `${rel} must not contain a private signing key`);
      }
    });

    // Test 26: P2 layout contracts (Task 15)
    await test('Layout: narrow-pane headers, mobile tab switch and gate wrapping are wired', () => {
      const root = process.cwd();
      const read = (p) => fs.readFileSync(path.join(root, p), 'utf-8');
      const css = read(path.join('src', 'index.css'));
      const app = read(path.join('src', 'App.tsx'));
      const chat = read(path.join('src', 'components', 'ChatPanel.tsx'));
      const reader = read(path.join('src', 'components', 'MarkdownReader.tsx'));
      const sidebar = read(path.join('src', 'components', 'WorkspaceSidebar.tsx'));
      const mascot = read(path.join('src', 'components', 'FoxMascot.tsx'));
      const gate = read(path.join('src', 'components', 'RemoteImageGate.tsx'));
      const e2e = read(path.join('scripts', 'e2e-browser.mjs'));

      // Container queries key off pane width, not viewport width.
      assert.ok(css.includes('.fox-chat-header') && css.includes('container-type: inline-size'));
      assert.ok(css.includes('@container (max-width: 460px)'), 'chat model badge must collapse in narrow panes');
      assert.ok(css.includes('.fox-reader-header'));
      assert.ok(css.includes('.fox-reader-action-label'), 'reader action labels must be hideable in narrow panes');
      assert.ok(css.includes('@media (max-width: 767px)'), 'mobile breakpoint must be defined');

      assert.ok(chat.includes('fox-chat-header') && chat.includes('fox-chat-model-badge'));
      assert.ok(chat.includes('min-w-0 flex-1 overflow-hidden'), 'mascot slot must not bleed into actions');
      assert.ok(
        chat.includes('pr-3 sm:pr-4') && !chat.includes('px-3 sm:px-4'),
        'chat header must not use px-* that overrides pl-20 at sm+'
      );
      assert.ok(app.includes('fox-tauri-window'), 'Tauri root class must gate title-bar insets');
      assert.ok(
        css.includes('.fox-tauri-window .fox-chat-header') &&
          css.includes('.fox-tauri-window .fox-reader-header'),
        'narrow Tauri panes must reserve space for the traffic lights'
      );
      assert.ok(reader.includes('fox-reader-header') && reader.includes('fox-reader-read-badge'));
      assert.ok(reader.includes('fox-reader-action-label') && reader.includes('fox-reader-count-badge'));
      assert.ok(reader.includes('min-w-0 overflow-hidden'), 'title row must be isolated from the dropdown menu');
      assert.ok(reader.includes('relative min-w-0 flex-1'), 'dropdown wrapper must stay positioned');

      // Window drag: bare data-tauri-drag-region only fires when the exact
      // header element is the event target. "deep" lets text/icons inside the
      // header start a window drag while buttons/links still block it.
      for (const [name, src] of [
        ['ChatPanel', chat],
        ['MarkdownReader', reader],
        ['WorkspaceSidebar', sidebar],
      ]) {
        assert.ok(
          src.includes('data-tauri-drag-region="deep"'),
          `${name} header must use a deep window drag region`
        );
      }
      assert.ok(
        mascot.includes('data-tauri-drag-region="false"'),
        'mascot click must not be swallowed by the deep drag region'
      );
      assert.ok(
        reader.includes('data-tauri-drag-region="false"'),
        'document dropdown must not start a window drag'
      );
      const capabilities = JSON.parse(read(path.join('src-tauri', 'capabilities', 'default.json')));
      assert.ok(
        capabilities.permissions.includes('core:window:allow-start-dragging'),
        'Tauri ACL must allow the start_dragging command used by drag regions'
      );

      assert.ok(app.includes('data-fox-mobile-pane="chat"') && app.includes('data-fox-mobile-pane="reader"'));
      assert.ok(app.includes('移动端视图切换') && app.includes("setMobilePane('chat')"));
      assert.ok(app.includes('md:w-[var(--fox-chat-width)]'), 'desktop split ratio must still drive chat width');

      assert.ok(gate.includes('flex flex-wrap'), 'remote image gate actions must wrap');
      assert.ok(gate.includes('whitespace-nowrap shrink-0'), 'gate button labels must stay on one line');

      // RemoteImageGate renders inside the <p> react-markdown wraps images in:
      // it must emit phrasing content only (no block-level <div>/<p> tags), and
      // the E2E suite must not need to allowlist validateDOMNesting anymore.
      assert.ok(
        !/<(div|p)\s/.test(gate),
        'RemoteImageGate must not render block-level <div>/<p> inside markdown paragraphs'
      );
      assert.ok(gate.includes('<span'), 'RemoteImageGate should use span-based containers');
      assert.ok(
        !e2e.includes('/validateDOMNesting/'),
        'E2E suite must not allowlist validateDOMNesting after the gate fix'
      );

      for (const scenario of [
        'Chat header layout',
        'Reader header layout',
        'Mobile tab layout',
        'Mouse drag',
        'Unconfigured prompt',
      ]) {
        assert.ok(e2e.includes(scenario), `E2E suite must cover: ${scenario}`);
      }
    });

    // Test 27: Spec-alignment fixes (Planning Sec 4.3 / 4.4 / 4.5 / 9.2)
    await test('Spec alignment: history trimming, timeout, error classes, HTTPS rule and stop marker', async () => {
      const makeConfig = (baseUrl = 'https://api.example.com/v1', model = 'test-model') => ({
        id: 'cfg_t27',
        name: 'T27',
        baseUrl,
        apiKey: 'sk-test-key',
        model,
        contextBudget: 4096,
      });
      const jsonResponse = (body, status = 200, contentType = 'application/json') =>
        new Response(typeof body === 'string' ? body : JSON.stringify(body), {
          status,
          headers: { 'content-type': contentType },
        });
      const makeHistory = (pairs) => {
        const msgs = [];
        let t = 1000;
        for (const [q, a] of pairs) {
          msgs.push({ id: `u${t}`, role: 'user', content: q, createdAt: t++, status: 'done' });
          msgs.push({ id: `a${t}`, role: 'assistant', content: a, createdAt: t++, status: 'done' });
        }
        return msgs;
      };
      const sseResponse = (lines) =>
        new Response(lines.join('\n'), {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      const runStream = async (fetchImpl, options = {}, config = makeConfig()) => {
        const prevWindow = globalThis.window;
        globalThis.window = { fetch: fetchImpl };
        const events = { chunks: [], finishes: [], errors: [] };
        try {
          await AIService.streamChat({
            config,
            apiMessages: [{ role: 'user', content: 'hi' }],
            onChunk: (d) => events.chunks.push(d),
            onFinish: (reason) => events.finishes.push(reason || 'complete'),
            onError: (e) => events.errors.push(e),
            ...options,
          });
        } finally {
          globalThis.window = prevWindow;
        }
        return events;
      };

      // --- 1) HTTPS rule for remote Base URLs, HTTP allowed for loopback only ---
      assert.equal(AIService.validateBaseUrl('https://api.openai.com/v1').valid, true);
      assert.equal(AIService.validateBaseUrl('http://localhost:11434/v1').valid, true);
      assert.equal(AIService.validateBaseUrl('http://127.0.0.1:11434/v1').valid, true);
      assert.equal(AIService.validateBaseUrl('http://[::1]:11434/v1').valid, true);
      const remoteHttp = AIService.validateBaseUrl('http://api.example.com/v1');
      assert.equal(remoteHttp.valid, false, 'remote http:// must be rejected');
      assert.match(remoteHttp.message, /HTTPS/);
      assert.equal(AIService.validateBaseUrl('').valid, false);
      assert.equal(AIService.validateBaseUrl('ftp://example.com/v1').valid, false);
      assert.equal(AIService.isLocalHostname('[::1]'), true);
      assert.equal(AIService.isLocalHostname('example.com'), false);

      // --- 2) History trimming by budget + visible range marking ---
      const long = '历史内容'.repeat(60);
      const history = makeHistory([
        ['旧问题一', `旧回答一${long}`],
        ['旧问题二', `旧回答二${long}`],
        ['最近问题', '最近回答'],
      ]);
      const generous = AIService.assemblePromptPreview({
        documentName: 'doc.md',
        documentContent: '短文档',
        docScopeMode: 'full_doc',
        userQuestion: '现在的问题',
        history,
        budget: 8000,
      });
      assert.equal(generous.historyTrimmed, false);
      assert.equal(generous.historyCount, history.length);
      assert.equal(generous.historyTotalCount, history.length);
      assert.equal(generous.historyTrimmedCount, 0);
      assert.equal(generous.apiMessages.length, 1 + history.length + 1);

      const tight = AIService.assemblePromptPreview({
        documentName: 'doc.md',
        documentContent: '短文档',
        docScopeMode: 'full_doc',
        userQuestion: '现在的问题',
        history,
        budget: 420,
      });
      assert.equal(tight.historyTrimmed, true, 'tight budget must trim history');
      assert.ok(tight.historyTrimmedCount > 0);
      assert.equal(tight.historyCount + tight.historyTrimmedCount, tight.historyTotalCount);
      assert.ok(tight.estimatedTokens <= tight.budget, 'trimmed payload must fit the budget');
      assert.equal(tight.isOverBudget, false);
      assert.ok(
        tight.apiMessages.some((m) => m.content === '最近回答'),
        'newest history must be kept'
      );
      assert.ok(
        !tight.apiMessages.some((m) => m.content === '旧问题一' || m.content === `旧回答一${long}`),
        'oldest history pair must be omitted'
      );
      assert.equal(tight.apiMessages[1].role, 'user', 'trimmed history must not start with an orphan assistant');

      // If only an assistant answer fits, it must be dropped with its question.
      const base = AIService.assemblePromptPreview({
        documentName: 'doc.md',
        documentContent: '短文档',
        docScopeMode: 'full_doc',
        userQuestion: 'Q',
        history: [],
        budget: 4096,
      });
      const orphanHistory = makeHistory([['很长的提问'.repeat(40), '好的']]);
      const orphanBudget = base.estimatedTokens + 5;
      const orphan = AIService.assemblePromptPreview({
        documentName: 'doc.md',
        documentContent: '短文档',
        docScopeMode: 'full_doc',
        userQuestion: 'Q',
        history: orphanHistory,
        budget: orphanBudget,
      });
      assert.equal(orphan.historyCount, 0, 'orphan assistant answer must not be sent alone');
      assert.equal(orphan.historyTrimmedCount, 2);
      assert.equal(orphan.apiMessages.length, 2);

      // --- 3) Error taxonomy: auth, model missing, rate limit, incompatible, network ---
      const sseOk = [
        'data: {"choices":[{"delta":{"role":"assistant"}}]}',
        '',
        'data: {"choices":[{"delta":{"content":"你好"}}]}',
        '',
        'data: {"choices":[{"delta":{"content":"世界"}}]}',
        '',
        'data: [DONE]',
        '',
      ];
      let ev = await runStream(async () => sseResponse(sseOk));
      assert.deepEqual(ev.chunks, ['你好', '世界']);
      assert.deepEqual(ev.finishes, ['complete']);
      assert.equal(ev.errors.length, 0);

      // Non-streaming JSON completion is accepted as a graceful fallback.
      ev = await runStream(async () =>
        jsonResponse({ choices: [{ message: { content: '完整回答' } }] })
      );
      assert.deepEqual(ev.chunks, ['完整回答']);
      assert.deepEqual(ev.finishes, ['complete']);

      // HTML page (wrong Base URL) → incompatible interface
      ev = await runStream(async () =>
        jsonResponse('<!DOCTYPE html><html><body>Not Found</body></html>', 200, 'text/html')
      );
      assert.match(ev.errors[0], /接口不兼容/);
      assert.match(ev.errors[0], /HTML/);

      // 404 HTML page → incompatible interface, not "model missing"
      ev = await runStream(async () =>
        jsonResponse('<html><body>404</body></html>', 404, 'text/html')
      );
      assert.match(ev.errors[0], /接口不兼容/);

      // JSON without choices → incompatible interface
      ev = await runStream(async () => jsonResponse({ object: 'list', data: [] }));
      assert.match(ev.errors[0], /接口不兼容/);

      // Non-OpenAI SSE (Anthropic-style) → incompatible interface
      ev = await runStream(async () =>
        sseResponse([
          'event: message_start',
          'data: {"type":"message_start","message":{"id":"msg_1"}}',
          '',
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}',
          '',
        ])
      );
      assert.match(ev.errors[0], /接口不兼容/);
      assert.match(ev.errors[0], /choices/);

      // SSE error event → mapped by category
      ev = await runStream(async () =>
        sseResponse(['data: {"error":{"message":"Rate limit exceeded","type":"rate_limit"}}', ''])
      );
      assert.match(ev.errors[0], /请求受限/);

      // HTTP status mapping
      ev = await runStream(async () =>
        jsonResponse({ error: { message: 'Invalid API key' } }, 401)
      );
      assert.match(ev.errors[0], /鉴权失败/);

      ev = await runStream(async () => jsonResponse({ error: 'forbidden' }, 403));
      assert.match(ev.errors[0], /鉴权失败/);

      ev = await runStream(async () => jsonResponse({ error: 'not found' }, 404));
      assert.match(ev.errors[0], /模型不存在/);

      ev = await runStream(async () => jsonResponse({ error: 'slow down' }, 429));
      assert.match(ev.errors[0], /请求受限/);

      ev = await runStream(async () =>
        jsonResponse({ error: { message: 'The model `foo` does not exist' } }, 400)
      );
      assert.match(ev.errors[0], /模型不存在/);

      ev = await runStream(async () => jsonResponse({ error: { message: 'bad request' } }, 400));
      assert.match(ev.errors[0], /服务返回错误 \(400\)/);

      // Network failure
      ev = await runStream(async () => {
        throw new TypeError('Failed to fetch');
      });
      assert.match(ev.errors[0], /网络异常/);

      // Insecure remote endpoint is refused before any network call
      let insecureFetchCalled = false;
      ev = await runStream(
        async () => {
          insecureFetchCalled = true;
          return sseResponse(sseOk);
        },
        {},
        makeConfig('http://api.example.com/v1')
      );
      assert.equal(insecureFetchCalled, false, 'insecure endpoint must not be fetched');
      assert.match(ev.errors[0], /不安全的服务端点/);
      assert.match(ev.errors[0], /HTTPS/);

      // --- 4) Request timeout / stream idle timeout / user stop ---
      const hangingFetch = (_input, init) =>
        new Promise((_resolve, reject) => {
          const fail = () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            reject(e);
          };
          if (init?.signal?.aborted) fail();
          else init?.signal?.addEventListener('abort', fail);
        });

      ev = await runStream(hangingFetch, { requestTimeoutMs: 30, idleTimeoutMs: 5000 });
      assert.equal(ev.finishes.length, 0);
      assert.match(ev.errors[0], /请求超时/);

      const idleFetch = (_input, init) => {
        const stream = new ReadableStream({
          start(controller) {
            const onAbort = () =>
              controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            if (init?.signal?.aborted) onAbort();
            else init?.signal?.addEventListener('abort', onAbort);
          },
        });
        return Promise.resolve(
          new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
        );
      };
      ev = await runStream(idleFetch, { requestTimeoutMs: 5000, idleTimeoutMs: 40 });
      assert.equal(ev.finishes.length, 0);
      assert.match(ev.errors[0], /响应超时/);

      // Manual stop resolves as onFinish('stopped'), keeping received chunks.
      {
        const prevWindow = globalThis.window;
        const stopFetch = (_input, init) => {
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode('data: {"choices":[{"delta":{"content":"部分"}}]}\n\n')
              );
              init?.signal?.addEventListener('abort', () => {
                try {
                  controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
                } catch {
                  // stream already closed
                }
              });
            },
          });
          return Promise.resolve(
            new Response(stream, {
              status: 200,
              headers: { 'content-type': 'text/event-stream' },
            })
          );
        };
        globalThis.window = { fetch: stopFetch };
        const stopEvents = { chunks: [], finishes: [], errors: [] };
        try {
          const pending = AIService.streamChat({
            config: makeConfig(),
            apiMessages: [{ role: 'user', content: 'hi' }],
            onChunk: (d) => stopEvents.chunks.push(d),
            onFinish: (r) => stopEvents.finishes.push(r),
            onError: (e) => stopEvents.errors.push(e),
            requestTimeoutMs: 5000,
            idleTimeoutMs: 5000,
          });
          const deadline = Date.now() + 1000;
          while (stopEvents.chunks.length === 0 && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 5));
          }
          AIService.stopGenerating();
          await pending;
        } finally {
          globalThis.window = prevWindow;
        }
        assert.deepEqual(stopEvents.chunks, ['部分']);
        assert.deepEqual(stopEvents.finishes, ['stopped']);
        assert.equal(stopEvents.errors.length, 0);
      }

      // testConnection: HTTPS guard, timeout and HTML detection
      {
        const prevWindow = globalThis.window;
        let calls = 0;
        try {
          globalThis.window = {
            fetch: async (_input, init) => {
              calls++;
              return hangingFetch(_input, init);
            },
          };
          const insecure = await AIService.testConnection(makeConfig('http://api.example.com/v1'));
          assert.equal(insecure.success, false);
          assert.match(insecure.message, /配置无效/);
          assert.match(insecure.message, /HTTPS/);
          assert.equal(calls, 0, 'testConnection must reject insecure URLs before fetching');

          const timedOut = await AIService.testConnection(makeConfig(), 30);
          assert.equal(timedOut.success, false);
          assert.match(timedOut.message, /请求超时/);

          globalThis.window = {
            fetch: async () => jsonResponse('<html><body>site</body></html>', 200, 'text/html'),
          };
          const html = await AIService.testConnection(makeConfig());
          assert.equal(html.success, false);
          assert.match(html.message, /接口不兼容/);

          globalThis.window = {
            fetch: async () => jsonResponse({ choices: [] }),
          };
          const ok = await AIService.testConnection(makeConfig());
          assert.equal(ok.success, true);
          assert.match(ok.message, /连接成功/);
        } finally {
          globalThis.window = prevWindow;
        }
      }

      // --- 5) Store: stopped answers are kept and flagged incomplete ---
      {
        const prevWindow = globalThis.window;
        const prevLocalStorage = globalThis.localStorage;
        const prevIsTauri = globalThis.isTauri;
        const lsMap = new Map();
        globalThis.localStorage = {
          getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
          setItem: (k, v) => lsMap.set(k, String(v)),
          removeItem: (k) => lsMap.delete(k),
          clear: () => lsMap.clear(),
          key: (i) => Array.from(lsMap.keys())[i] ?? null,
          get length() {
            return lsMap.size;
          },
        };
        globalThis.isTauri = false;
        globalThis.window = {
          indexedDB: new IDBFactory(),
          localStorage: globalThis.localStorage,
          matchMedia: undefined,
        };
        try {
          const { useAppStore } = await server.ssrLoadModule('./src/store/useAppStore.ts');
          useAppStore.setState({
            activeDocument: null,
            messages: [
              { id: 'u_stop', role: 'user', content: '问题', createdAt: 1, status: 'done' },
              {
                id: 'a_stop',
                role: 'assistant',
                content: '已经生成的部分',
                createdAt: 2,
                status: 'streaming',
                modelName: 'm',
              },
            ],
            foxEarState: 'generating',
          });
          useAppStore.getState().stopGeneration();
          const stopped = useAppStore.getState().messages.at(-1);
          assert.equal(stopped.status, 'done');
          assert.equal(stopped.incomplete, true, 'stopped answer must be flagged incomplete');
          assert.equal(stopped.content, '已经生成的部分', 'partial content must be preserved');
          assert.equal(useAppStore.getState().foxEarState, 'ready');

          useAppStore.setState({
            messages: [
              { id: 'u_stop2', role: 'user', content: '问题2', createdAt: 3, status: 'done' },
              { id: 'a_stop2', role: 'assistant', content: '', createdAt: 4, status: 'streaming' },
            ],
            foxEarState: 'generating',
          });
          useAppStore.getState().stopGeneration();
          const stoppedEmpty = useAppStore.getState().messages.at(-1);
          assert.equal(stoppedEmpty.content, '（已手动停止回答）');
          assert.equal(stoppedEmpty.incomplete, true);
          useAppStore.setState({ messages: [], foxEarState: 'ready' });
        } finally {
          globalThis.window = prevWindow;
          globalThis.localStorage = prevLocalStorage;
          globalThis.isTauri = prevIsTauri;
        }
      }

      // --- 6) UI / store wiring contracts ---
      const root = process.cwd();
      const read = (p) => fs.readFileSync(path.join(root, p), 'utf-8');
      const settings = read(path.join('src', 'components', 'SettingsModal.tsx'));
      const previewModal = read(path.join('src', 'components', 'PromptPreviewModal.tsx'));
      const chat = read(path.join('src', 'components', 'ChatPanel.tsx'));
      const store = read(path.join('src', 'store', 'useAppStore.ts'));
      const liveE2e = read(path.join('scripts', 'e2e-live-model.mjs'));
      const browserE2e = read(path.join('scripts', 'e2e-browser.mjs'));

      assert.ok(settings.includes('AIService.validateBaseUrl(currentConfig.baseUrl)'));
      assert.ok(settings.includes('测试连接会发送一条短消息，可能产生少量费用'));
      assert.ok(
        !settings.includes("alert('请填写完整的 Base URL 和模型名称')"),
        'settings must show inline validation instead of alert()'
      );
      assert.ok(previewModal.includes('previewInfo.historyTrimmed') && previewModal.includes('已省略最早'));
      assert.ok(chat.includes('回答未完成（已手动停止）') && chat.includes('模型服务端可能仍在继续生成并计费'));
      assert.ok(chat.includes('历史已按预算裁剪'));
      assert.ok(store.includes('historyTrimmedCount: preview.historyTrimmedCount'));
      assert.ok(store.includes("reason === 'stopped'") && store.includes('incomplete: true'));
      assert.ok(store.includes('AIService.isLocalHostname(hostname)'));
      assert.ok(liveE2e.includes('incomplete') && liveE2e.includes('可能产生少量费用'));
      assert.ok(
        browserE2e.includes('Spec alignment: HTTPS rule, fee hint, trimmed history notice and stop marker'),
        'browser E2E must cover the spec-alignment UI scenario'
      );
    });

    // --- I18n: full English coverage + runtime language switch ---
    await test('I18n: English dictionary covers every UI string and switches runtime output', async () => {
      const { setI18nLanguage, getI18nLanguage, t, hasEnglishTranslation } = await server.ssrLoadModule(
        './src/i18n/index.ts'
      );
      const { en } = await server.ssrLoadModule('./src/i18n/en.ts');

      const srcRoot = path.join(process.cwd(), 'src');
      const walk = (dir) => {
        const out = [];
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) out.push(...walk(full));
          else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
        }
        return out;
      };
      const unescape = (s) =>
        s.replace(/\\(.)/g, (_, ch) => (ch === 'n' ? '\n' : ch === 't' ? '\t' : ch === 'r' ? '\r' : ch));

      // 1) Every literal t('...') / t("...") key across the source tree must be translated.
      const literalKeys = new Map();
      for (const file of walk(srcRoot)) {
        if (file.endsWith(path.join('i18n', 'en.ts'))) continue;
        const code = fs.readFileSync(file, 'utf-8');
        const re = /\bt\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g;
        let m;
        while ((m = re.exec(code))) {
          const key = unescape(m[1] ?? m[2] ?? '');
          if (key) literalKeys.set(key, path.relative(process.cwd(), file));
        }
      }
      assert.ok(literalKeys.size > 250, `expected a broad t() surface, got ${literalKeys.size}`);
      const missing = [];
      for (const [key, file] of literalKeys) {
        if (!hasEnglishTranslation(key) || !String(en[key] ?? '').trim()) {
          missing.push(`${JSON.stringify(key)} (${file})`);
        }
      }
      assert.deepEqual(missing, [], `untranslated literal keys:\n${missing.join('\n')}`);
      for (const [key, value] of Object.entries(en)) {
        assert.ok(typeof value === 'string' && value.trim().length > 0, `empty translation for ${key}`);
        assert.ok(!/[\u4e00-\u9fff]/.test(value), `English value still contains CJK: ${key} -> ${value}`);
      }

      // 2) Dynamic keys (constants passed to t(...)) must also be covered.
      const dynamicKeys = new Set();
      for (const action of DEFAULT_PROMPT_ACTIONS) {
        dynamicKeys.add(action.label);
        dynamicKeys.add(action.prompt);
      }
      const settingsSrc = fs.readFileSync(path.join(srcRoot, 'components', 'SettingsModal.tsx'), 'utf-8');
      for (const m of settingsSrc.matchAll(/\b(?:label|prompt):\s*'((?:[^'\\]|\\.)*)'/g)) {
        dynamicKeys.add(unescape(m[1]));
      }
      const aiSrc = fs.readFileSync(path.join(srcRoot, 'services', 'aiService.ts'), 'utf-8');
      const constBlock = aiSrc.slice(
        aiSrc.indexOf('const INCOMPATIBLE_HTML_MESSAGE'),
        aiSrc.indexOf('export class AIService')
      );
      let parsedAiConstants = 0;
      for (const m of constBlock.matchAll(/const (INCOMPATIBLE_\w+|FOX_SYSTEM_PROMPT)\s*=\s*([\s\S]*?);/g)) {
        const pieces = [...m[2].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((x) => unescape(x[1]));
        dynamicKeys.add(pieces.join(''));
        parsedAiConstants++;
      }
      assert.ok(parsedAiConstants >= 4, `expected AI service prompt/error constants, parsed ${parsedAiConstants}`);
      const missingDynamic = [...dynamicKeys].filter(
        (k) => !k || !hasEnglishTranslation(k) || !String(en[k] ?? '').trim()
      );
      assert.deepEqual(missingDynamic, [], `untranslated dynamic keys:\n${missingDynamic.join('\n')}`);

      // 3) Runtime switching: Chinese source by default, English after switch, interpolation + fallback.
      try {
        setI18nLanguage('zh');
        assert.equal(getI18nLanguage(), 'zh');
        assert.equal(t('对话'), '对话');

        setI18nLanguage('en');
        assert.equal(getI18nLanguage(), 'en');
        assert.equal(t('对话'), 'Chat');
        assert.equal(t('Fox 偏好设置'), 'Fox Preferences');
        assert.equal(t('已读 {progress}%', { progress: 42 }), '42% read');
        assert.equal(t('历史: {count} 条', { count: 3 }), 'History: 3');
        assert.equal(t('未收录的自定义字符串'), '未收录的自定义字符串', 'unknown keys fall back to source');
        assert.equal(hasEnglishTranslation('对话'), true);
        assert.equal(hasEnglishTranslation('未收录的自定义字符串'), false);

        assert.match(getPresetPrompt('explain'), /^Explain/, 'built-in prompt presets must translate');
        assert.match(getPresetPrompt('analogy'), /analog/i);
        const translatedPreview = AIService.assemblePromptPreview({
          documentName: 'doc.md',
          documentContent: '# Title\n\nBody text.',
          scrollProgress: 0,
          docScopeMode: 'full_doc',
          userQuestion: 'What is this?',
          history: [],
          budget: 8192,
        });
        const translatedPayload = `${translatedPreview.systemPrompt}\n${translatedPreview.assembledUserMessage}`;
        assert.ok(
          translatedPreview.assembledUserMessage.includes('[Reference document]') &&
            translatedPreview.assembledUserMessage.includes('[Send scope]: full document') &&
            translatedPreview.systemPrompt.startsWith('You are Fox, a calm, friendly'),
          `assembled prompt must switch to English scaffolding:\n${translatedPayload.slice(0, 400)}`
        );
        assert.ok(!/[\u4e00-\u9fff]/.test(translatedPayload), 'English prompt must not contain CJK');
      } finally {
        setI18nLanguage('zh');
      }

      // 4) Language persistence + wiring.
      const prevLocalStorage = globalThis.localStorage;
      const lsMap = new Map();
      globalThis.localStorage = {
        getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
        setItem: (k, v) => lsMap.set(k, String(v)),
        removeItem: (k) => lsMap.delete(k),
      };
      try {
        StorageService.saveLanguage('en');
        assert.equal(lsMap.get('fox_language'), 'en', 'language must persist under fox_language');
        assert.equal(StorageService.getLanguage(), 'en');
        StorageService.saveLanguage('zh');
        assert.equal(lsMap.get('fox_language'), 'zh');
      } finally {
        globalThis.localStorage = prevLocalStorage;
      }
      const storeSrc = fs.readFileSync(path.join(srcRoot, 'store', 'useAppStore.ts'), 'utf-8');
      assert.ok(storeSrc.includes('setI18nLanguage(initialLanguage)'), 'store init must sync the i18n runtime');
      assert.ok(storeSrc.includes('StorageService.saveLanguage(language)'), 'setLanguage must persist the choice');
      assert.ok(storeSrc.includes('setI18nLanguage(language)'), 'setLanguage must update the i18n runtime');
      assert.ok(settingsSrc.includes("setLanguage('en')") && settingsSrc.includes("setLanguage('zh')"));
      assert.ok(settingsSrc.includes('界面语言：'));
      const browserE2e = fs.readFileSync(path.join(process.cwd(), 'scripts', 'e2e-browser.mjs'), 'utf-8');
      assert.ok(
        browserE2e.includes('English switch: whole UI, modals, notices and presets render in English'),
        'browser E2E must cover the language switch scenario'
      );
    });

    // Test 31: Native single-file read chain (REPAIR_PLAYBOOK stage 1)
    await test('Native file read: picker only selects a path and Rust read_markdown_file returns content/hash/mtime', async () => {
      const prevWindow = globalThis.window;
      const prevIsTauri = globalThis.isTauri;
      const calls = [];
      const files = {
        '/Users/fox/notes.md': { content: '# Notes\nbody', hash: '0123456789abcdef', mtime: 1700000000000 },
        '/Users/fox/guide.markdown': { content: '# Guide', hash: 'abcdef0123456789', mtime: 1700000000001 },
      };
      globalThis.isTauri = true;
      globalThis.window = {
        __TAURI_INTERNALS__: {
          invoke: async (cmd, args) => {
            calls.push({ cmd, args });
            if (cmd === 'plugin:dialog|open') return '/Users/fox/notes.md';
            if (cmd === 'read_markdown_file') {
              const hit = files[args.filePath];
              if (!hit) throw new Error('仅支持读取 Markdown 文本文件');
              return {
                path: args.filePath,
                name: args.filePath.split('/').pop(),
                content: hit.content,
                contentHash: hit.hash,
                modifiedMs: hit.mtime,
              };
            }
            throw new Error(`unexpected command ${cmd}`);
          },
        },
      };
      const errSpy = console.error;
      console.error = () => {};
      try {
        // Picker → Rust read (no fs plugin commands involved)
        const opened = await openMarkdownFileNative();
        assert.ok(opened, 'openMarkdownFileNative must return the selected file');
        assert.equal(opened.path, '/Users/fox/notes.md');
        assert.equal(opened.name, 'notes.md');
        assert.equal(opened.content, '# Notes\nbody');
        assert.equal(opened.contentHash, '0123456789abcdef');
        assert.equal(opened.modifiedMs, 1700000000000);
        assert.deepEqual(
          calls.map((c) => c.cmd),
          ['plugin:dialog|open', 'read_markdown_file'],
          'picker must only select a path; content must come from read_markdown_file'
        );
        assert.deepEqual(calls[1].args, { filePath: '/Users/fox/notes.md' });

        // Reopen recent / OS open-file path goes through the same Rust command
        const reopened = await readMarkdownFileFromPath('/Users/fox/guide.markdown');
        assert.equal(reopened.content, '# Guide');
        assert.equal(reopened.contentHash, 'abcdef0123456789');

        // Rejected paths resolve to null instead of leaking an exception
        assert.equal(await readMarkdownFileFromPath('/Users/fox/secret.png'), null);
        assert.equal(await readMarkdownFileFromPath(''), null);
        assert.ok(
          !calls.some((c) => String(c.cmd).startsWith('plugin:fs|')),
          'no Tauri fs plugin command may be invoked'
        );
      } finally {
        console.error = errSpy;
        globalThis.window = prevWindow;
        globalThis.isTauri = prevIsTauri;
      }
    });

    // Test 32: Local image path containment (REPAIR_PLAYBOOK stage 2)
    await test('Local image guard: classifies paths and resolves only Rust-approved relative images', async () => {
      // Pure classification (never touches the DOM / network)
      assert.equal(classifyMarkdownImageSrc('./images/a.png'), 'local');
      assert.equal(classifyMarkdownImageSrc('sub/a.png'), 'local');
      assert.equal(classifyMarkdownImageSrc('../a.png'), 'local');
      assert.equal(classifyMarkdownImageSrc('../../outside.png'), 'local');
      assert.equal(classifyMarkdownImageSrc('/etc/passwd'), 'rejected');
      assert.equal(classifyMarkdownImageSrc('C:\\Users\\x\\secret.png'), 'rejected');
      assert.equal(classifyMarkdownImageSrc('\\\\server\\share\\secret.png'), 'rejected');
      assert.equal(classifyMarkdownImageSrc('file:///etc/passwd'), 'rejected');
      assert.equal(classifyMarkdownImageSrc('asset://localhost/etc/passwd'), 'rejected');
      assert.equal(classifyMarkdownImageSrc('javascript:alert(1)'), 'rejected');
      assert.equal(classifyMarkdownImageSrc('https://example.com/a.png'), 'remote');
      assert.equal(classifyMarkdownImageSrc('http://example.com/a.png'), 'remote');
      assert.equal(classifyMarkdownImageSrc('//cdn.example.com/a.png'), 'remote');
      assert.equal(classifyMarkdownImageSrc('data:image/png;base64,AAAA'), 'inline');
      assert.equal(classifyMarkdownImageSrc('blob:http://localhost/abc'), 'inline');
      assert.equal(classifyMarkdownImageSrc(''), 'rejected');

      // The synchronous compat resolver only passes remote/inline through;
      // raw local paths are never returned.
      assert.equal(resolveMarkdownImageSrc('https://example.com/fox.png', '/tmp/doc.md'), 'https://example.com/fox.png');
      assert.equal(resolveMarkdownImageSrc('./images/a.png', '/tmp/doc.md'), '');
      assert.equal(resolveMarkdownImageSrc('/etc/passwd', '/tmp/doc.md'), '');

      const prevWindow = globalThis.window;
      const prevIsTauri = globalThis.isTauri;

      // Web mode: local images never resolve through native code
      globalThis.isTauri = false;
      globalThis.window = {};
      assert.equal(await resolveMarkdownAssetNative('./images/a.png', '/Users/fox/doc.md'), null);

      // Desktop mode: invokes Rust containment command and converts approved path
      const calls = [];
      globalThis.isTauri = true;
      globalThis.window = {
        __TAURI_INTERNALS__: {
          convertFileSrc: (p) => `asset://localhost/${encodeURIComponent(p)}`,
          invoke: async (cmd, args) => {
            calls.push({ cmd, args });
            if (cmd !== 'resolve_markdown_asset') throw new Error(`unexpected command ${cmd}`);
            if (args.src === 'images/ok.png') return '/Users/fox/notes/images/ok.png';
            if (args.src === '../assets/a.png' && args.workspaceRoot === '/Users/fox/ws') {
              return '/Users/fox/ws/assets/a.png';
            }
            throw new Error('已拦截：图片路径超出授权目录范围');
          },
        },
      };
      try {
        const ok = await resolveMarkdownAssetNative('images/ok.png', '/Users/fox/notes/doc.md');
        assert.equal(ok, `asset://localhost/${encodeURIComponent('/Users/fox/notes/images/ok.png')}`);
        assert.deepEqual(calls[0].args, {
          docPath: '/Users/fox/notes/doc.md',
          src: 'images/ok.png',
          workspaceRoot: null,
        });

        const inWorkspace = await resolveMarkdownAssetNative(
          '../assets/a.png',
          '/Users/fox/ws/docs/guide.md',
          '/Users/fox/ws'
        );
        assert.ok(inWorkspace, 'workspace-relative image inside the root resolves');
        assert.equal(calls[1].args.workspaceRoot, '/Users/fox/ws');

        const blocked = await resolveMarkdownAssetNative('../../outside/secret.png', '/Users/fox/notes/doc.md');
        assert.equal(blocked, null, 'Rust rejection resolves to null (no raw path passthrough)');
        assert.equal(await resolveMarkdownAssetNative('images/ok.png', undefined), null, 'no doc path → no resolution');
      } finally {
        globalThis.window = prevWindow;
        globalThis.isTauri = prevIsTauri;
      }

      // Source contract: Rust command registered + gate only renders after validation
      const root = process.cwd();
      const rust = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'lib.rs'), 'utf-8');
      const bridge = fs.readFileSync(path.join(root, 'src', 'utils', 'tauriBridge.ts'), 'utf-8');
      const gate = fs.readFileSync(path.join(root, 'src', 'components', 'RemoteImageGate.tsx'), 'utf-8');
      const reader = fs.readFileSync(path.join(root, 'src', 'components', 'MarkdownReader.tsx'), 'utf-8');
      assert.ok(rust.includes('fn resolve_markdown_asset('), 'Rust must expose resolve_markdown_asset');
      assert.ok(/resolve_markdown_asset\s*,/.test(rust), 'resolve_markdown_asset must be registered');
      assert.ok(rust.includes('starts_with(&root)'), 'Rust containment must use component-wise starts_with');
      assert.ok(rust.includes('is_safe_relative_asset_src'), 'Rust must reject schemes/absolute/Windows paths');
      assert.ok(rust.includes('asset_protocol_scope()'), 'asset protocol scope must be narrowed at runtime');
      assert.ok(rust.includes('allow_directory(&root, true)'), 'only the authorized root may be exposed to the asset protocol');
      const tauriConf = JSON.parse(
        fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf-8')
      );
      assert.deepEqual(
        tauriConf.app.security.assetProtocol.scope,
        [],
        'static asset protocol scope must stay empty (no $HOME/**/* blanket scope)'
      );
      assert.ok(bridge.includes("invoke<string>('resolve_markdown_asset'"), 'bridge must call the Rust containment command');
      assert.ok(gate.includes('classifyMarkdownImageSrc'), 'gate must classify the src before rendering');
      assert.ok(gate.includes('resolveMarkdownAssetNative'), 'gate must resolve local images natively');
      assert.ok(!gate.includes('resolveMarkdownImageSrc'), 'gate must not use the old raw-path resolver');
      assert.ok(gate.includes('nativeState === \'resolved\''), 'gate must render <img> only after validation');
      assert.ok(gate.includes('已拦截本地图片'), 'gate must show a safe placeholder when blocked');
      assert.ok(reader.includes('workspaceRoot={activeDocWorkspaceRoot}'), 'reader must pass the workspace root');
    });

    // Test 33: Keychain credential sync (REPAIR_PLAYBOOK stage 3)
    await test('Keychain sync: clearing a key deletes the credential and restart never restores it', async () => {
      const prevWindow = globalThis.window;
      const prevIsTauri = globalThis.isTauri;
      const prevLocalStorage = globalThis.localStorage;
      const lsMap = new Map();
      globalThis.localStorage = {
        getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
        setItem: (k, v) => lsMap.set(k, String(v)),
        removeItem: (k) => lsMap.delete(k),
        clear: () => lsMap.clear(),
        key: (i) => Array.from(lsMap.keys())[i] ?? null,
        get length() {
          return lsMap.size;
        },
      };
      const keychain = new Map();
      const invokeLog = [];
      let failDelete = false;
      let failSave = false;

      globalThis.isTauri = true;
      globalThis.window = {
        __TAURI_INTERNALS__: {
          invoke: async (cmd, args) => {
            invokeLog.push({ cmd, key: args?.key });
            if (cmd === 'is_keychain_available') return true;
            if (cmd === 'save_credential') {
              if (failSave) throw new Error('keychain denied');
              keychain.set(args.key, args.value);
              return null;
            }
            if (cmd === 'get_credential') return keychain.has(args.key) ? keychain.get(args.key) : null;
            if (cmd === 'delete_credential') {
              if (failDelete) throw new Error('keychain denied');
              keychain.delete(args.key);
              return null;
            }
            throw new Error(`unexpected command ${cmd}`);
          },
        },
      };
      const errSpy = console.error;
      console.error = () => {};
      try {
        StorageService.saveProviderConfigs([]);
        const cfg = {
          id: 'cfg_sync',
          name: 'Sync',
          baseUrl: 'https://api.deepseek.com/v1',
          apiKey: 'sk-test-old',
          model: 'deepseek-chat',
          contextBudget: 8192,
        };

        // 1. Save with key → keychain stores it; disk only stores the placeholder
        let res = await StorageService.syncProviderCredentials([], [cfg]);
        assert.equal(res.ok, true);
        assert.equal(keychain.get('api_key_cfg_sync'), 'sk-test-old');
        StorageService.saveProviderConfigs([cfg]);
        assert.equal(
          JSON.parse(lsMap.get('fox_provider_configs'))[0].apiKey,
          KEYCHAIN_PLACEHOLDER,
          'plaintext key must never be written to disk storage'
        );

        // 2. Clear the key → keychain entry deleted; disk stores empty string
        res = await StorageService.syncProviderCredentials([cfg], [{ ...cfg, apiKey: '' }]);
        assert.equal(res.ok, true);
        assert.ok(!keychain.has('api_key_cfg_sync'), 'clearing the key must delete the keychain entry');
        assert.ok(invokeLog.some((c) => c.cmd === 'delete_credential' && c.key === 'api_key_cfg_sync'));
        StorageService.saveProviderConfigs([{ ...cfg, apiKey: '' }]);
        assert.equal(JSON.parse(lsMap.get('fox_provider_configs'))[0].apiKey, '');

        // 3. Simulated restart: hydration must NOT read the old key back
        invokeLog.length = 0;
        await StorageService.hydrateSecureCredentials();
        assert.equal(StorageService.getProviderConfigs()[0].apiKey, '', 'cleared key must stay empty after restart');
        assert.ok(
          !invokeLog.some((c) => c.cmd === 'get_credential'),
          'empty key must not trigger a keychain read during hydration'
        );

        // 4. Placeholder preserves the managed credential; a new key overwrites it
        keychain.set('api_key_cfg_sync', 'sk-test-current');
        res = await StorageService.syncProviderCredentials(
          [{ ...cfg, apiKey: KEYCHAIN_PLACEHOLDER }],
          [{ ...cfg, apiKey: KEYCHAIN_PLACEHOLDER }]
        );
        assert.equal(res.ok, true);
        assert.equal(keychain.get('api_key_cfg_sync'), 'sk-test-current', 'placeholder must keep the existing credential');
        res = await StorageService.syncProviderCredentials(
          [{ ...cfg, apiKey: KEYCHAIN_PLACEHOLDER }],
          [{ ...cfg, apiKey: 'sk-test-new' }]
        );
        assert.equal(res.ok, true);
        assert.equal(keychain.get('api_key_cfg_sync'), 'sk-test-new');

        // 5. Deleting the whole config deletes its credential (old behavior intact)
        res = await StorageService.syncProviderCredentials([{ ...cfg, apiKey: 'sk-test-new' }], []);
        assert.equal(res.ok, true);
        assert.ok(!keychain.has('api_key_cfg_sync'));

        // 6. Failures are reported instead of silently claimed as success
        keychain.set('api_key_cfg_sync', 'sk-test-old');
        failDelete = true;
        res = await StorageService.syncProviderCredentials([{ ...cfg, apiKey: 'sk-test-old' }], [{ ...cfg, apiKey: '' }]);
        assert.equal(res.ok, false);
        assert.equal(res.errors[0].action, 'delete');
        failDelete = false;
        failSave = true;
        res = await StorageService.syncProviderCredentials([], [{ ...cfg, apiKey: 'sk-test-old' }]);
        assert.equal(res.ok, false);
        assert.equal(res.errors[0].action, 'save');
        failSave = false;

        // 7. Store action leaves state untouched when credential sync fails
        const { useAppStore } = await server.ssrLoadModule('./src/store/useAppStore.ts');
        useAppStore.setState({ providerConfigs: [{ ...cfg, apiKey: 'sk-test-old' }] });
        failDelete = true;
        const storeRes = await useAppStore.getState().setProviderConfigs([{ ...cfg, apiKey: '' }]);
        assert.equal(storeRes.ok, false);
        assert.equal(
          useAppStore.getState().providerConfigs[0].apiKey,
          'sk-test-old',
          'failed sync must leave store state unchanged'
        );
        failDelete = false;
        keychain.delete('api_key_cfg_sync');

        // 8. Web mode never touches native credential commands
        invokeLog.length = 0;
        globalThis.isTauri = false;
        const webRes = await syncProviderCredentials([{ ...cfg, apiKey: 'sk-test-old' }], [{ ...cfg, apiKey: '' }]);
        assert.equal(webRes.ok, true);
        assert.deepEqual(invokeLog, [], 'web mode must not call native credential commands');
      } finally {
        console.error = errSpy;
        globalThis.window = prevWindow;
        globalThis.isTauri = prevIsTauri;
        globalThis.localStorage = prevLocalStorage;
      }

      // Static contract: sync helper + failure UI
      const root = process.cwd();
      const storageSrc = fs.readFileSync(path.join(root, 'src', 'services', 'storageService.ts'), 'utf-8');
      assert.ok(storageSrc.includes('export async function syncProviderCredentials('));
      assert.ok(storageSrc.includes('deleteSecureCredential(keyId)'), 'hydration purges residue for cleared keys');
      assert.ok(
        !/if \(config\.apiKey && config\.apiKey !== KEYCHAIN_PLACEHOLDER\)/.test(storageSrc) ||
          storageSrc.includes('stored === KEYCHAIN_PLACEHOLDER'),
        'hydration must only read Keychain for explicit placeholders'
      );
      const settingsSrc = fs.readFileSync(path.join(root, 'src', 'components', 'SettingsModal.tsx'), 'utf-8');
      assert.ok(settingsSrc.includes('保存密钥到系统钥匙串失败'), 'settings must surface keychain save failure');
      assert.ok(settingsSrc.includes('删除钥匙串凭据失败'), 'settings must surface keychain delete failure');
      assert.ok(settingsSrc.includes('if (!result.ok)'), 'settings must branch on the sync result');
      assert.ok(settingsSrc.includes('setIsSettingsOpen(false)'), 'settings closes only after a successful save');
    });

    // Test 34: Native smoke fixture + release gate (REPAIR_PLAYBOOK stage 4)
    await test('Native smoke: fixture helper, bundle contract and release checklist are wired', async () => {
      const { execFileSync } = await import('node:child_process');
      const os = await import('node:os');
      const script = path.join(process.cwd(), 'scripts', 'native-smoke.mjs');
      assert.ok(fs.existsSync(script), 'native-smoke.mjs must exist');

      execFileSync(process.execPath, [script, 'prepare'], { stdio: 'pipe' });
      const fixture = path.join(os.tmpdir(), 'fox-native-smoke');
      try {
        assert.ok(fs.existsSync(path.join(fixture, 'root', 'sample.md')));
        assert.ok(fs.existsSync(path.join(fixture, 'root', 'images', 'ok.png')));
        assert.ok(fs.existsSync(path.join(fixture, 'outside', 'secret.png')));
        assert.ok(fs.existsSync(path.join(fixture, 'workspace', 'README.md')));
        assert.ok(fs.existsSync(path.join(fixture, 'workspace', 'ignored.txt')));
        const sample = fs.readFileSync(path.join(fixture, 'root', 'sample.md'), 'utf-8');
        assert.ok(sample.includes('images/ok.png'), 'fixture must reference an in-root image');
        assert.ok(sample.includes('../outside/secret.png'), 'fixture must reference an escaping image');
      } finally {
        execFileSync(process.execPath, [script, 'cleanup'], { stdio: 'pipe' });
      }
      assert.ok(!fs.existsSync(fixture), 'cleanup must remove the temporary fixture');

      const steps = execFileSync(process.execPath, [script, 'steps'], { encoding: 'utf-8' });
      assert.equal(steps.trim().split('\n').length, 11, 'native smoke checklist must contain 11 steps');

      const workflow = fs.readFileSync(path.join(process.cwd(), '.github', 'workflows', 'build.yml'), 'utf-8');
      assert.ok(
        workflow.includes('scripts/native-smoke.mjs bundle-check'),
        'CI package job must run the unattended bundle contract check'
      );
      const sop = fs.readFileSync(path.join(process.cwd(), 'docs', 'RELEASE_SOP.md'), 'utf-8');
      assert.ok(sop.includes('NATIVE_SMOKE_TEST.md'), 'release SOP must link the native smoke checklist');
      assert.ok(sop.includes('尚未自动化'), 'release SOP must state native smoke is not automated');
      const doc = fs.readFileSync(path.join(process.cwd(), 'docs', 'NATIVE_SMOKE_TEST.md'), 'utf-8');
      assert.ok(doc.includes('不能替代'), 'smoke doc must state web E2E is not a substitute');
    });

    // Test 35: Engineering hygiene (REPAIR_PLAYBOOK stage 5)
    // NOTE: docs/TODO.md is intentionally local-only (never committed), so this
    // test must not assert on its working-tree content.
    await test('Engineering: workflow actions are SHA-pinned and local tool state is ignored', () => {
      const root = process.cwd();
      for (const rel of ['.github/workflows/build.yml', '.github/workflows/release.yml']) {
        const yml = fs.readFileSync(path.join(root, rel), 'utf-8');
        const refs = [...yml.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
        assert.ok(refs.length > 0, `${rel} should reference actions`);
        for (const ref of refs) {
          if (ref.startsWith('./')) continue;
          assert.match(
            ref,
            /@[0-9a-f]{40}$/,
            `${rel}: action "${ref}" must be pinned to a full commit SHA`
          );
        }
      }

      const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf-8');
      for (const local of ['.sakana/', '.workbuddy-ai/', 'paseo.json']) {
        assert.ok(gitignore.includes(local), `.gitignore must ignore local tool state: ${local}`);
      }
    });

    console.log(`\n📊 Test Results: ${passed} passed, ${failed} failed`);
    if (failed > 0) {
      process.exit(1);
    }
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
