import React, { useEffect, useState, memo } from 'react';
import { ShieldAlert, ShieldCheck, Eye, AlertTriangle } from 'lucide-react';
import {
  classifyMarkdownImageSrc,
  isTauriApp,
  resolveMarkdownAssetNative,
} from '../utils/tauriBridge';
import { isImageDomainTrusted, extractImageHostname } from '../utils/security';
import { useI18n } from '../i18n/useI18n';

export interface RemoteImageGateProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  alt?: string;
  filePath?: string;
  workspaceRoot?: string;
  trustedDomains?: string[];
  allowedUrls?: Set<string>;
  allowAllDocImages?: boolean;
  onAllowImage?: (url: string) => void;
  onTrustDomain?: (domain: string) => void;
  onAllowAllDocImages?: () => void;
}

/**
 * NOTE: react-markdown wraps standalone Markdown images in a `<p>` element, so
 * this component must render phrasing content only. Every container below is a
 * `<span>` with explicit block/flex display classes instead of `<div>` / `<p>`
 * to avoid invalid `<div>`-inside-`<p>` markup (React `validateDOMNesting`).
 */
export const RemoteImageGate: React.FC<RemoteImageGateProps> = memo(
  ({
    src,
    alt,
    filePath,
    workspaceRoot,
    trustedDomains = [],
    allowedUrls,
    allowAllDocImages = false,
    onAllowImage,
    onTrustDomain,
    onAllowAllDocImages,
    className,
    ...props
  }) => {
    const { t } = useI18n();
    const [localAllowed, setLocalAllowed] = useState(false);
    const [hasError, setHasError] = useState(false);
    const [nativeSrc, setNativeSrc] = useState<string | null>(null);
    const [nativeState, setNativeState] = useState<'idle' | 'pending' | 'resolved' | 'blocked'>('idle');

    const resolvedSrc = (src || '').trim();
    const kind = classifyMarkdownImageSrc(resolvedSrc);

    // Local relative images are never rendered from the raw path: they must
    // first pass Rust canonical-path containment inside the authorized root.
    useEffect(() => {
      let cancelled = false;
      setHasError(false);
      if (kind !== 'local') {
        setNativeSrc(null);
        setNativeState('idle');
        return;
      }
      if (!isTauriApp() || !filePath) {
        setNativeSrc(null);
        setNativeState('blocked');
        return;
      }
      setNativeSrc(null);
      setNativeState('pending');
      void resolveMarkdownAssetNative(resolvedSrc, filePath, workspaceRoot).then((assetUrl) => {
        if (cancelled) return;
        if (assetUrl) {
          setNativeSrc(assetUrl);
          setNativeState('resolved');
        } else {
          setNativeSrc(null);
          setNativeState('blocked');
        }
      });
      return () => {
        cancelled = true;
      };
    }, [resolvedSrc, kind, filePath, workspaceRoot]);

    if (!resolvedSrc) return null;

    const blockedPlaceholder = (
      <span
        className="flex my-3 p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-900/60 text-xs text-neutral-600 dark:text-neutral-400 items-center gap-2"
        title={alt || undefined}
      >
        <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
        <span className="truncate">{t('已拦截本地图片：路径超出授权目录或文件不可用')}</span>
      </span>
    );

    // Absolute paths, file:/asset: or unknown schemes are rejected outright
    if (kind === 'rejected') {
      return blockedPlaceholder;
    }

    // Relative local image: only render after Rust path validation succeeded
    if (kind === 'local') {
      if (nativeState === 'resolved' && nativeSrc) {
        if (hasError) {
          return blockedPlaceholder;
        }
        return (
          <img
            src={nativeSrc}
            alt={alt || ''}
            loading="lazy"
            onError={() => setHasError(true)}
            className={
              className ||
              'max-w-full rounded-md shadow-sm my-3 border border-neutral-200 dark:border-neutral-800'
            }
            {...props}
          />
        );
      }
      if (nativeState === 'blocked') {
        return blockedPlaceholder;
      }
      return (
        <span className="flex my-3 p-3 rounded-lg border border-dashed border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 text-xs text-neutral-500 dark:text-neutral-400 items-center gap-2">
          <span className="truncate">{t('正在校验本地图片…')}</span>
        </span>
      );
    }

    // Inline data:/blob: images carry no local-file or network risk
    if (kind === 'inline') {
      return (
        <img
          src={resolvedSrc}
          alt={alt || ''}
          loading="lazy"
          className={
            className ||
            'max-w-full rounded-md shadow-sm my-3 border border-neutral-200 dark:border-neutral-800'
          }
          {...props}
        />
      );
    }

    // Remote URL → confirmation gate
    const hostname = extractImageHostname(resolvedSrc);
    const isDomainTrusted = isImageDomainTrusted(hostname, trustedDomains);
    const isUrlAllowed = allowedUrls?.has(resolvedSrc) || localAllowed;
    const isPermitted = allowAllDocImages || isDomainTrusted || isUrlAllowed;

    // When permitted, render the actual <img> tag
    if (isPermitted) {
      if (hasError) {
        return (
          <span className="flex my-3 p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-900/60 text-xs text-neutral-600 dark:text-neutral-400 items-center justify-between gap-3">
            <span className="flex items-center gap-2 min-w-0 truncate">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="truncate">
                {t('外链图片加载失败：{source}', {
                  source: alt ? `“${alt}”` : hostname || resolvedSrc,
                })}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setHasError(false)}
              className="px-2.5 py-1 text-[11px] font-medium rounded bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 dark:hover:bg-neutral-600 text-neutral-800 dark:text-neutral-200 shrink-0 transition-colors"
            >
              {t('重试')}
            </button>
          </span>
        );
      }

      return (
        <span className="relative group my-3 inline-block max-w-full">
          <img
            src={resolvedSrc}
            alt={alt || ''}
            loading="lazy"
            onError={() => setHasError(true)}
            className={
              className ||
              'max-w-full rounded-md shadow-sm border border-neutral-200 dark:border-neutral-800 transition-opacity'
            }
            {...props}
          />
          {hostname && (
            <span className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-2 right-2 text-[10px] bg-neutral-950/75 text-neutral-300 backdrop-blur-sm px-1.5 py-0.5 rounded pointer-events-none select-none font-mono">
              {hostname}
            </span>
          )}
        </span>
      );
    }

    // Default Gate: Block remote network request and display interactive confirmation card
    return (
      <span className="block my-3.5 p-3 rounded-xl border border-dashed border-amber-300/80 dark:border-amber-700/60 bg-amber-50/40 dark:bg-amber-950/20 text-neutral-800 dark:text-neutral-200 text-xs select-none transition-all">
        <span className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="flex items-start gap-2.5 min-w-0">
            <span className="p-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0">
              <ShieldAlert className="w-4 h-4" />
            </span>
            <span className="block min-w-0">
              <span className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                  {t('外链图片已拦截')}
                </span>
                <span className="text-[10px] text-amber-700 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-900/40 px-1.5 py-0.5 rounded font-medium">
                  {t('防信标追踪')}
                </span>
                {hostname && (
                  <span
                    className="font-mono text-[10px] text-neutral-600 dark:text-neutral-400 bg-neutral-200/70 dark:bg-neutral-800/80 px-1.5 py-0.5 rounded truncate max-w-[200px]"
                    title={resolvedSrc}
                  >
                    {hostname}
                  </span>
                )}
              </span>
              <span
                className="block text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 truncate"
                title={alt || resolvedSrc}
              >
                {alt ? t('图片描述：“{alt}”', { alt }) : resolvedSrc}
              </span>
            </span>
          </span>

          {/* Action buttons — flex-wrap + nowrap keeps each label on one line
              when the gate card is squeezed into a phone-width reader pane. */}
          <span className="flex flex-wrap items-center gap-1.5 self-stretch sm:self-center sm:shrink-0 sm:justify-end">
            <button
              type="button"
              onClick={() => {
                setLocalAllowed(true);
                onAllowImage?.(resolvedSrc);
              }}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-white dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 border border-neutral-300 dark:border-neutral-700 shadow-sm transition-colors whitespace-nowrap shrink-0"
              title={t('单次加载这张图片')}
            >
              <Eye className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400" />
              <span>{t('加载此图')}</span>
            </button>

            {hostname && (
              <button
                type="button"
                onClick={() => {
                  setLocalAllowed(true);
                  onTrustDomain?.(hostname);
                }}
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30 transition-colors whitespace-nowrap shrink-0"
                title={t('信任并自动加载来自 {hostname} 的所有图片', { hostname })}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>{t('信任域名')}</span>
              </button>
            )}

            {onAllowAllDocImages && (
              <button
                type="button"
                onClick={onAllowAllDocImages}
                className="px-2 py-1 text-[11px] font-medium text-neutral-500 dark:text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-colors whitespace-nowrap shrink-0"
                title={t('放行本文档内所有的外链图片')}
              >
                {t('全部放行')}
              </button>
            )}
          </span>
        </span>
      </span>
    );
  }
);

RemoteImageGate.displayName = 'RemoteImageGate';
