import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUpCircle, Download, ExternalLink, Loader2, X } from 'lucide-react';
import type { Update } from '@tauri-apps/plugin-updater';
import { isTauriApp, openExternal } from '../utils/tauriBridge';
import { useI18n } from '../i18n/useI18n';

const RELEASES_URL = 'https://github.com/yourwayai/fox/releases/latest';
/** Let the first paint and reading restore settle before touching the network. */
const UPDATE_CHECK_DELAY_MS = 10_000;
const UPDATE_CHECK_TIMEOUT_MS = 15_000;

type UpdatePhase = 'available' | 'downloading' | 'installing' | 'error';

/**
 * Delayed, silent auto-update check (Tauri updater plugin).
 *
 * The check never blocks reading and failures are swallowed: being offline, a
 * missing endpoint or a malformed manifest must not surface any UI. Only a real
 * update (a signed manifest with a higher semver) opens the prompt. Update
 * packages are verified by the updater plugin against the minisign public key
 * in `tauri.conf.json` before anything is installed.
 */
export const UpdatePrompt: React.FC = () => {
  const { t, language } = useI18n();
  const [update, setUpdate] = useState<Update | null>(null);
  const [phase, setPhase] = useState<UpdatePhase>('available');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ downloaded: number; total: number } | null>(null);

  useEffect(() => {
    // Never replace a dev build, and never run in the browser/Web mode.
    if (!import.meta.env.PROD || !isTauriApp()) return;

    let disposed = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const { check } = await import('@tauri-apps/plugin-updater');
          const found = await check({ timeout: UPDATE_CHECK_TIMEOUT_MS });
          if (!found || disposed) return;
          setUpdate(found);
          setPhase('available');
        } catch (err) {
          // Silent by design — see the component doc comment.
          console.debug('[update] check skipped:', err);
        }
      })();
    }, UPDATE_CHECK_DELAY_MS);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, []);

  const dismiss = useCallback(() => {
    setUpdate(null);
  }, []);

  const install = useCallback(async () => {
    if (!update) return;
    setPhase('downloading');
    setError(null);
    setProgress({ downloaded: 0, total: 0 });

    try {
      let downloaded = 0;
      let total = 0;
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength ?? 0;
          setProgress({ downloaded: 0, total });
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength;
          setProgress({ downloaded, total });
        } else if (event.event === 'Finished') {
          setPhase('installing');
        }
      });

      // On Windows the installer exits the app during install; relaunch is a
      // no-op there but brings macOS/Linux back with the new version.
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (err) {
      setPhase('error');
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [update]);

  if (!update) return null;

  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;
  const releasedAt = update.date ? new Date(update.date) : null;
  const releasedLabel =
    releasedAt && !Number.isNaN(releasedAt.getTime())
      ? releasedAt.toLocaleDateString(language === 'zh' ? 'zh-CN' : 'en-US')
      : null;
  const busy = phase === 'downloading' || phase === 'installing';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 backdrop-blur-sm select-none p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fox-update-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-[#1b1b1e]">
        <div className="flex items-start gap-3 px-5 pt-5">
          <div className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-orange-50 text-fox-darkOrange dark:bg-orange-950/40 dark:text-fox-orange">
            <ArrowUpCircle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2
              id="fox-update-title"
              className="text-sm font-semibold text-neutral-900 dark:text-neutral-100"
            >
              {t('发现新版本 v{version}', { version: update.version })}
            </h2>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
              {t('当前 v{version}', { version: update.currentVersion })}
              {releasedLabel ? ` · ${t('发布于 {date}', { date: releasedLabel })}` : ''}
            </p>
          </div>
          {!busy && (
            <button
              type="button"
              onClick={dismiss}
              aria-label={t('稍后更新')}
              className="rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-600 dark:hover:bg-neutral-800 dark:hover:text-neutral-300"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {update.body && update.body.trim() && (
          <div className="mx-5 mt-4 max-h-44 overflow-y-auto whitespace-pre-wrap rounded-xl bg-neutral-50 p-3 text-xs leading-relaxed text-neutral-600 dark:bg-neutral-900/60 dark:text-neutral-300">
            {update.body}
          </div>
        )}

        <div className="px-5 pb-2 pt-4" aria-live="polite">
          {phase === 'downloading' && (
            <div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                <div
                  className="h-full rounded-full bg-fox-orange transition-[width] duration-300"
                  style={{ width: percent === null ? '15%' : `${percent}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                {percent === null
                  ? t('正在下载更新…')
                  : t('正在下载更新… {percent}%', { percent: percent ?? 0 })}
              </p>
            </div>
          )}
          {phase === 'installing' && (
            <p className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t('正在安装，完成后应用会自动重启…')}
            </p>
          )}
          {phase === 'error' && (
            <p className="text-xs text-red-600 dark:text-red-400" role="alert">
              {t('更新失败：{error}。你可以稍后重试，或前往 Releases 手动下载。', {
                error: error || t('未知错误'),
              })}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-neutral-100 px-5 py-4 dark:border-neutral-800/80">
          <button
            type="button"
            onClick={() => openExternal(RELEASES_URL)}
            className="inline-flex items-center gap-1 text-xs text-neutral-500 transition-colors hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t('查看更新说明')}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={dismiss}
              disabled={busy}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              {t('稍后')}
            </button>
            <button
              type="button"
              onClick={() => void install()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-fox-orange px-3.5 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {phase === 'error' ? t('重试更新') : busy ? t('更新中…') : t('立即更新')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
