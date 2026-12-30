import {useRef, useState, type ChangeEvent} from 'react';
import {RefreshCw, Trash2, Upload} from 'lucide-react';
import type {FeedSource} from '../types';
import {formatRelativeDate} from '../lib/coverArt';

interface FeedsManagerProps {
  feeds: FeedSource[];
  articleCounts: Record<string, number>;
  offlineCount: number;
  storageBytes: number | null;
  refreshingFeedId: string | null;
  isRefreshingAll: boolean;
  onRefreshFeed: (feed: FeedSource) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onRemoveFeed: (feedId: string) => void;
  onClearOffline: () => Promise<void>;
  onOpenAddFeed: () => void;
  onUploadXml: (file: File, topics: string[]) => Promise<void>;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes <= 0) return 'Under 1 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FeedsManager({
  feeds,
  articleCounts,
  offlineCount,
  storageBytes,
  refreshingFeedId,
  isRefreshingAll,
  onRefreshFeed,
  onRefreshAll,
  onRemoveFeed,
  onClearOffline,
  onOpenAddFeed,
  onUploadXml,
}: FeedsManagerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingXml, setUploadingXml] = useState(false);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setUploadError(null);
    setUploadingXml(true);
    void onUploadXml(file, [])
      .catch((err) => {
        setUploadError(err instanceof Error ? err.message : 'Unable to import this XML file.');
      })
      .finally(() => {
        setUploadingXml(false);
      });
  };

  return (
    <section className="mx-auto max-w-[1280px] px-6 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-zinc-950 pb-6 dark:border-zinc-50">
        <div>
          <h1 className="font-editorial text-3xl font-black tracking-tight text-zinc-950 dark:text-zinc-50 md:text-5xl">
            Publications &amp; Offline Archive
          </h1>
          <p className="mt-2 max-w-xl text-sm font-medium text-zinc-600 dark:text-zinc-400">
            Manage your subscribed RSS and Atom feeds and local offline storage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xml,.rss,.atom,.opml,application/xml,text/xml,text/x-opml"
            onChange={handleFileChange}
            className="hidden"
            aria-label="Upload XML feed or OPML file"
          />
          <button
            type="button"
            disabled={uploadingXml}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-100 transition-colors disabled:opacity-60 cursor-pointer dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:hover:bg-zinc-800"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{uploadingXml ? 'Importing…' : 'Upload XML'}</span>
          </button>
          <button
            type="button"
            onClick={() => void onRefreshAll()}
            disabled={isRefreshingAll}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-100 transition-colors disabled:opacity-60 cursor-pointer dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:hover:bg-zinc-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingAll ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isRefreshingAll ? 'Refreshing…' : 'Refresh All'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenAddFeed}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-zinc-950 px-4 py-2.5 text-xs font-bold text-white hover:bg-zinc-800 transition-colors cursor-pointer dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <span>Add Feed</span>
          </button>
        </div>
      </div>

      {uploadError && (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-red-500/30 bg-red-600/5 px-4 py-2.5 text-xs font-semibold text-red-600 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400"
        >
          {uploadError}
        </p>
      )}

      {/* Offline Archive Summary Row */}
      <div className="grid gap-6 border-b border-zinc-200 py-7 sm:grid-cols-3 dark:border-zinc-800">
        <div>
          <div className="text-xs font-bold text-zinc-500 dark:text-zinc-400">Active Publications</div>
          <div className="mt-1 font-editorial text-4xl font-black tabular-nums text-zinc-950 dark:text-zinc-50">
            {feeds.length}
          </div>
        </div>
        <div>
          <div className="text-xs font-bold text-zinc-500 dark:text-zinc-400">Offline Reading Queue</div>
          <div className="mt-1 font-editorial text-4xl font-black tabular-nums text-zinc-950 dark:text-zinc-50">
            {offlineCount} {offlineCount === 1 ? 'story' : 'stories'}
          </div>
        </div>
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="text-xs font-bold text-zinc-500 dark:text-zinc-400">Local Cache Size</div>
            <div className="mt-1 font-editorial text-4xl font-black tabular-nums text-zinc-950 dark:text-zinc-50">
              {formatBytes(storageBytes)}
            </div>
          </div>
          {offlineCount > 0 && (
            <button
              type="button"
              onClick={() => void onClearOffline()}
              className="whitespace-nowrap text-xs font-bold text-red-600 hover:underline underline-offset-4 cursor-pointer dark:text-red-400"
            >
              Clear Offline Cache
            </button>
          )}
        </div>
      </div>

      {/* Subscriptions List */}
      <div className="mt-2 divide-y divide-zinc-200 dark:divide-zinc-800">
        {feeds.length === 0 ? (
          <div className="py-16 text-center">
            <h2 className="font-editorial text-2xl font-black text-zinc-950 dark:text-zinc-50">
              No publications yet
            </h2>
            <p className="mt-1.5 text-sm font-medium text-zinc-500 dark:text-zinc-400">
              Add an RSS feed URL or upload an XML file to build your reading list.
            </p>
          </div>
        ) : (
          feeds.map((feed) => {
          const count = articleCounts[feed.id] ?? 0;
          const isRefreshing = refreshingFeedId === feed.id;
          return (
            <div
              key={feed.id}
              className="flex flex-wrap items-center justify-between gap-4 py-5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-editorial text-xl font-extrabold text-zinc-950 dark:text-zinc-50">
                    {feed.name}
                  </h2>
                  {(feed.topics?.length ? feed.topics : feed.category ? [feed.category] : []).length > 0 && (
                    <>
                      <span className="text-xs text-zinc-400">·</span>
                      <span className="text-xs font-bold text-red-600 dark:text-red-400">
                        {feed.topics?.length ? feed.topics.join(' · ') : feed.category}
                      </span>
                    </>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <span className="truncate max-w-md font-mono text-[11px]">
                    {feed.url.startsWith('xml://')
                      ? `Uploaded XML · ${feed.url.slice(6)}`
                      : feed.isBuiltIn
                        ? 'Built-in offline starter edition'
                        : feed.url}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-semibold text-zinc-700 dark:text-zinc-300">
                    {count} {count === 1 ? 'article' : 'articles'}
                  </span>
                  {feed.lastFetchedAt && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Synced {formatRelativeDate(feed.lastFetchedAt)}</span>
                    </>
                  )}
                </div>
                {feed.lastError && (
                  <p className="mt-1.5 text-xs font-semibold text-red-600 dark:text-red-400">
                    Could not refresh: {feed.lastError}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!feed.isBuiltIn && !feed.url.startsWith('xml://') && (
                  <button
                    type="button"
                    onClick={() => void onRefreshFeed(feed)}
                    disabled={isRefreshing || isRefreshingAll}
                    aria-label={`Refresh ${feed.name}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-100 transition-colors disabled:opacity-50 cursor-pointer dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Refresh</span>
                  </button>
                )}
                {!feed.isBuiltIn && (
                  <button
                    type="button"
                    onClick={() => onRemoveFeed(feed.id)}
                    aria-label={`Remove ${feed.name}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-bold text-zinc-600 hover:border-red-500/50 hover:text-red-600 transition-colors cursor-pointer dark:border-zinc-700 dark:text-zinc-400 dark:hover:border-red-500/50 dark:hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>
          );
        })
        )}
      </div>
    </section>
  );
}
