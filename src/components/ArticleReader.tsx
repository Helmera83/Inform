import {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  CloudDownload,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Type,
} from 'lucide-react';
import type {Article, ReaderFontSize} from '../types';
import {ArticleCover} from './ArticleCover';
import {formatFullDate} from '../lib/coverArt';
import {parseSafeArticleHtml, type SafeNode} from '../lib/safeContent';

interface ArticleReaderProps {
  article: Article;
  fontSize: ReaderFontSize;
  onChangeFontSize: (size: ReaderFontSize) => void;
  onClose: () => void;
  onToggleSave: (articleId: string) => void;
  onToggleOffline: (articleId: string) => void;
  onArtDirectCover: (article: Article) => Promise<void>;
  isGeneratingCover: boolean;
  coverError: string | null;
}

function renderInline(nodes: SafeNode[], keyPrefix: string) {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <span key={key}>{node.value}</span>;
      case 'strong':
        return (
          <strong key={key} className="font-bold text-zinc-950 dark:text-white">
            {renderInline(node.children, key)}
          </strong>
        );
      case 'em':
        return <em key={key} className="italic">{renderInline(node.children, key)}</em>;
      case 'code':
        return (
          <code
            key={key}
            className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[0.88em] font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
          >
            {node.value}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline decoration-red-600/50 underline-offset-4 text-red-600 hover:decoration-red-600 dark:text-red-400 dark:decoration-red-400/50"
          >
            {renderInline(node.children, key)}
          </a>
        );
      case 'br':
        return <br key={key} />;
    }
  });
}

const FONT_SIZE_CLASSES: Record<ReaderFontSize, string> = {
  sm: 'text-[15.5px] leading-[1.72]',
  md: 'text-[17.5px] leading-[1.76]',
  lg: 'text-[19.5px] leading-[1.78]',
};

export function ArticleReader({
  article,
  fontSize,
  onChangeFontSize,
  onClose,
  onToggleSave,
  onToggleOffline,
  onArtDirectCover,
  isGeneratingCover,
  coverError,
}: ArticleReaderProps) {
  const [progress, setProgress] = useState(0);
  const [copied, setCopied] = useState(false);
  const [preferIllustrated, setPreferIllustrated] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.scrollTo({top: 0, behavior: 'auto'});
    setProgress(0);
    setPreferIllustrated(false);
  }, [article.id]);

  useEffect(() => {
    const handleScroll = () => {
      const el = document.documentElement;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (maxScroll <= 0) {
        setProgress(100);
        return;
      }
      setProgress(Math.min(100, Math.max(0, (el.scrollTop / maxScroll) * 100)));
    };
    window.addEventListener('scroll', handleScroll, {passive: true});
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const blocks = useMemo(
    () => parseSafeArticleHtml(article.contentHtml, article.link, article.imageUrl),
    [article.contentHtml, article.link, article.imageUrl]
  );

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(article.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be restricted in some iframes
    }
  };

  const handleGenerateClick = async () => {
    setPreferIllustrated(true);
    await onArtDirectCover(article);
  };

  const firstParagraphIndex = blocks.findIndex((b) => b.type === 'p');
  const displayImage = preferIllustrated ? undefined : article.imageUrl;

  return (
    <article ref={containerRef} className="min-h-[80vh] pb-24">
      {/* Bold reading progress bar */}
      <div className="fixed top-0 left-0 right-0 z-50 h-[3px] bg-transparent pointer-events-none">
        <div
          className="h-full bg-red-600 dark:bg-red-500 transition-[width] duration-150 ease-out"
          style={{width: `${progress}%`}}
        />
      </div>

      {/* Reader Action Bar */}
      <div className="border-b border-zinc-200 dark:border-zinc-800">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 text-sm font-bold text-zinc-950 hover:text-red-600 transition-colors cursor-pointer dark:text-zinc-50 dark:hover:text-red-400"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Edition</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {/* Font size selector */}
            <div
              className="inline-flex items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
              role="group"
              aria-label="Reading text size"
            >
              <Type className="w-3.5 h-3.5 mx-1.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
              {(['sm', 'md', 'lg'] as ReaderFontSize[]).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => onChangeFontSize(size)}
                  className={`px-2 py-1 text-xs font-bold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    fontSize === size
                      ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-50'
                      : 'text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50'
                  }`}
                >
                  {size.toUpperCase()}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onToggleOffline(article.id)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                article.isOfflineCached
                  ? 'border-red-600/30 bg-red-600/10 text-red-600 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-400'
                  : 'border-zinc-300 text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              <CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{article.isOfflineCached ? 'Saved Offline' : 'Save Offline'}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleSave(article.id)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                article.isSaved
                  ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-50 dark:bg-zinc-50 dark:text-zinc-950'
                  : 'border-zinc-300 text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" fill={article.isSaved ? 'currentColor' : 'none'} aria-hidden="true" />
              <span>{article.isSaved ? 'Bookmarked' : 'Bookmark'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-bold text-zinc-800 hover:bg-zinc-100 transition-colors cursor-pointer dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Copy Link</span>
                </>
              )}
            </button>

            <a
              href={article.link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-bold text-zinc-800 hover:bg-zinc-100 transition-colors dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Original</span>
            </a>
          </div>
        </div>
      </div>

      {/* Article Header */}
      <header className="mx-auto max-w-[860px] px-6 pt-12 pb-8 text-center">
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-bold text-zinc-500 dark:text-zinc-400">
          <span className="text-red-600 dark:text-red-400">{article.category}</span>
          <span aria-hidden="true">·</span>
          <span className="text-zinc-900 dark:text-zinc-200">{article.feedName}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{article.readTimeMinutes} min read</span>
        </div>

        <h1 className="font-editorial headline-balance mt-5 text-[clamp(2.15rem,4.6vw,3.6rem)] font-black leading-[1.04] tracking-[-0.035em] text-zinc-950 dark:text-white">
          {article.title}
        </h1>

        {article.excerpt && (
          <p className="mx-auto mt-5 max-w-[62ch] text-base font-medium leading-relaxed text-zinc-600 dark:text-zinc-300 md:text-lg">
            {article.excerpt}
          </p>
        )}

        <div className="mt-7 flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
          <span className="text-zinc-900 dark:text-zinc-100">By {article.author}</span>
          <span aria-hidden="true">·</span>
          <span>{formatFullDate(article.publishedAt)}</span>
        </div>
      </header>

      {/* Hero Visual Plate */}
      <div className="mx-auto max-w-[1080px] px-6">
        <ArticleCover
          title={article.title}
          category={article.category}
          imageUrl={displayImage}
          coverSpec={article.coverSpec}
          aspectClassName="aspect-[16/9]"
          showPlateCaption={!displayImage}
          priority
        />

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs font-medium text-zinc-500 dark:text-zinc-400">
          <span>
            {displayImage
              ? article.imageCaption || `${article.feedName} editorial photograph`
              : article.coverSpec?.caption || 'Art-directed editorial cover plate'}
          </span>

          <div className="flex items-center gap-3">
            {article.imageUrl && preferIllustrated && (
              <button
                type="button"
                onClick={() => setPreferIllustrated(false)}
                className="font-bold underline underline-offset-4 hover:text-zinc-950 dark:hover:text-zinc-50 cursor-pointer"
              >
                Show Photo
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleGenerateClick()}
              disabled={isGeneratingCover}
              className="inline-flex items-center gap-1.5 font-bold text-red-600 hover:underline underline-offset-4 disabled:opacity-60 cursor-pointer dark:text-red-400"
            >
              {isGeneratingCover ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Directing Cover…</span>
                </>
              ) : (
                <>
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{article.coverSpec?.isAiDirected ? 'Redesign Cover Plate' : 'AI Art Direct Cover'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {coverError && (
          <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400" role="alert">
            {coverError}
          </p>
        )}
      </div>

      {/* Long-form Reading Column */}
      <div className={`mx-auto mt-12 max-w-[68ch] px-6 font-normal text-zinc-800 dark:text-zinc-200 ${FONT_SIZE_CLASSES[fontSize]}`}>
        {blocks.length > 0 ? (
          <div className="space-y-6">
            {blocks.map((block, idx) => {
              switch (block.type) {
                case 'p':
                  return (
                    <p
                      key={idx}
                      className={idx === firstParagraphIndex && blocks.length >= 2 ? 'drop-cap' : ''}
                    >
                      {renderInline(block.children, `p-${idx}`)}
                    </p>
                  );
                case 'h2':
                  return (
                    <h2
                      key={idx}
                      className="font-editorial pt-6 text-2xl font-extrabold leading-tight tracking-tight text-zinc-950 dark:text-white"
                    >
                      {block.text}
                    </h2>
                  );
                case 'h3':
                  return (
                    <h3
                      key={idx}
                      className="font-editorial pt-4 text-xl font-bold leading-snug text-zinc-950 dark:text-white"
                    >
                      {block.text}
                    </h3>
                  );
                case 'blockquote':
                  return (
                    <blockquote
                      key={idx}
                      className="my-10 border-y-2 border-zinc-950 py-7 text-center font-editorial text-2xl font-extrabold leading-tight tracking-tight text-zinc-950 dark:border-zinc-50 dark:text-white"
                    >
                      {renderInline(block.children, `bq-${idx}`)}
                    </blockquote>
                  );
                case 'ul':
                  return (
                    <ul key={idx} className="list-disc pl-6 space-y-2 marker:text-red-600 dark:marker:text-red-400">
                      {block.items.map((item, itemIdx) => (
                        <li key={itemIdx}>{renderInline(item, `ul-${idx}-${itemIdx}`)}</li>
                      ))}
                    </ul>
                  );
                case 'ol':
                  return (
                    <ol key={idx} className="list-decimal pl-6 space-y-2 marker:text-red-600 dark:marker:text-red-400">
                      {block.items.map((item, itemIdx) => (
                        <li key={itemIdx}>{renderInline(item, `ol-${idx}-${itemIdx}`)}</li>
                      ))}
                    </ol>
                  );
                case 'figure':
                  return (
                    <figure key={idx} className="my-8">
                      <img
                        src={block.src}
                        alt={block.alt}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-full rounded-xl object-cover bg-zinc-100 dark:bg-zinc-900"
                      />
                      {block.caption && (
                        <figcaption className="mt-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                          {block.caption}
                        </figcaption>
                      )}
                    </figure>
                  );
                case 'hr':
                  return <hr key={idx} className="my-10 border-zinc-200 dark:border-zinc-800" />;
              }
            })}
          </div>
        ) : (
          <p className="drop-cap">{article.excerpt}</p>
        )}

        {/* End-of-article colophon */}
        <footer className="mt-16 border-t-2 border-zinc-950 pt-7 dark:border-zinc-50">
          <div className="flex flex-wrap items-center justify-between gap-4 text-xs font-medium text-zinc-500 dark:text-zinc-400">
            <span>
              Published in <strong className="font-bold text-zinc-950 dark:text-zinc-50">{article.feedName}</strong>
              {article.isOfflineCached ? ' · Cached locally for offline reading' : ''}
            </span>
            <a
              href={article.link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-bold text-red-600 hover:underline underline-offset-4 dark:text-red-400"
            >
              <span>Read full source article</span>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          </div>
        </footer>
      </div>
    </article>
  );
}
