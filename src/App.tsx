import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ArrowRight,
  Bookmark,
  CloudDownload,
  Moon,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  ActiveSection,
  Article,
  CoverArtworkSpec,
  FeedSource,
  ReaderFontSize,
  ThemeMode,
} from './types';
import {PRELOADED_FEED_IDS} from './lib/seedData';
import {
  clearOfflineCache,
  deleteArticlesByFeed,
  estimateStorageBytes,
  getMeta,
  loadArticles,
  loadFeeds,
  purgeFeedAndArticles,
  putArticle,
  saveArticles,
  saveFeeds,
  setMeta,
} from './lib/storage';
import {buildFallbackCoverSpec, formatRelativeDate} from './lib/coverArt';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {ArticleCover} from './components/ArticleCover';
import {ArticleReader} from './components/ArticleReader';
import {AddFeedModal} from './components/AddFeedModal';
import {FeedsManager} from './components/FeedsManager';
import {PWAInstallButton} from './components/PWAInstallButton';
import {parseUploadedXml} from './lib/xmlImport';

interface ApiRssResponse {
  title: string;
  description: string;
  siteUrl: string;
  feedUrl: string;
  articles: Array<{
    id: string;
    title: string;
    link: string;
    author: string;
    publishedAt: string;
    excerpt: string;
    contentHtml: string;
    imageUrl?: string;
    categories: string[];
    readTimeMinutes: number;
  }>;
  error?: string;
}

const SECTION_NAV: Array<{id: ActiveSection; label: string}> = [
  {id: 'latest', label: 'Latest'},
  {id: 'saved', label: 'Saved'},
  {id: 'offline', label: 'Offline'},
  {id: 'feeds', label: 'Feeds'},
];

const THEME_STORAGE_KEY = 'folio-theme';
const FONT_SIZE_KEY = 'folio-reader-font-size';

export default function App() {
  const isOnline = useOnlineStatus();

  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    }
    return 'light';
  });

  const [fontSize, setFontSize] = useState<ReaderFontSize>(() => {
    try {
      const saved = localStorage.getItem(FONT_SIZE_KEY);
      if (saved === 'sm' || saved === 'md' || saved === 'lg') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'md';
  });

  const [feeds, setFeeds] = useState<FeedSource[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [hydrated, setHydrated] = useState(false);

  const [activeSection, setActiveSection] = useState<ActiveSection>('latest');
  const [userTopics, setUserTopics] = useState<string[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedFeedFilter, setSelectedFeedFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unread' | 'saved' | 'offline'>('all');
  const [readTimeFilter, setReadTimeFilter] = useState<'all' | 'short' | 'long'>('all');
  const [coverFilter, setCoverFilter] = useState<'all' | 'photo' | 'illustrated'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'shortest' | 'longest'>('newest');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null);
  const [showAddFeedModal, setShowAddFeedModal] = useState(false);

  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const [refreshingFeedId, setRefreshingFeedId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [storageBytes, setStorageBytes] = useState<number | null>(null);

  const [isGeneratingCover, setIsGeneratingCover] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);

  // Sync theme class on <html> and theme-color meta tag
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#09090B' : '#FFFFFF');
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(FONT_SIZE_KEY, fontSize);
    } catch {
      // Ignore
    }
  }, [fontSize]);

  // Escape key closes modals or article reader
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showAddFeedModal) {
          setShowAddFeedModal(false);
        } else if (selectedArticleId) {
          setSelectedArticleId(null);
          setCoverError(null);
        } else if (searchOpen) {
          setSearchOpen(false);
          setSearchQuery('');
        } else if (filterOpen) {
          setFilterOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [showAddFeedModal, selectedArticleId, searchOpen, filterOpen]);

  const showTransientNotice = useCallback((message: string) => {
    setStatusNotice(message);
    window.setTimeout(() => {
      setStatusNotice((current) => (current === message ? null : current));
    }, 3500);
  }, []);

  const refreshStorageEstimate = useCallback(async () => {
    const usage = await estimateStorageBytes();
    setStorageBytes(usage);
  }, []);

  // Fetch a single RSS feed from the backend proxy
  const fetchFeedFromServer = useCallback(
    async (feed: FeedSource): Promise<{updatedFeed: FeedSource; fetchedArticles: Article[]}> => {
      const response = await fetch(`/api/rss?url=${encodeURIComponent(feed.url)}`);
      const rawText = await response.text();
      let payload: ApiRssResponse | null = null;
      try {
        payload = JSON.parse(rawText) as ApiRssResponse;
      } catch {
        throw new Error(
          response.status === 404
            ? 'The feed proxy endpoint (/api/rss) was not found on this deployment. Redeploy with the /api serverless functions included.'
            : `Unexpected response from feed service (HTTP ${response.status}).`
        );
      }
      if (!response.ok || payload.error) {
        throw new Error(payload.error || 'Failed to load feed.');
      }

      const nowIso = new Date().toISOString();
      const updatedFeed: FeedSource = {
        ...feed,
        name: feed.name || payload.title,
        siteUrl: payload.siteUrl || feed.siteUrl,
        description: payload.description || feed.description,
        lastFetchedAt: nowIso,
        lastError: undefined,
      };

      const feedTopics = feed.topics ?? [];
      const primaryCategory = feedTopics[0] || feed.category || 'Feed';
      const mapped: Article[] = payload.articles.map((item) => ({
        id: item.id,
        feedId: feed.id,
        feedName: updatedFeed.name,
        category: primaryCategory,
        title: item.title,
        link: item.link,
        author: item.author || updatedFeed.name,
        publishedAt: item.publishedAt,
        excerpt: item.excerpt,
        contentHtml: item.contentHtml,
        imageUrl: item.imageUrl,
        coverSpec: item.imageUrl
          ? undefined
          : buildFallbackCoverSpec(item.title, primaryCategory),
        categories: Array.from(new Set([...feedTopics, ...(item.categories ?? [])])),
        readTimeMinutes: item.readTimeMinutes,
      }));

      return {updatedFeed, fetchedArticles: mapped};
    },
    []
  );

  // Best-effort og:image lookup for newly imported articles missing feed images
  const hydrateMissingImages = useCallback(async (candidates: Article[]) => {
    const targets = candidates.filter((a) => !a.imageUrl && /^https?:\/\//.test(a.link)).slice(0, 4);
    if (targets.length === 0) return;

    await Promise.all(
      targets.map(async (article) => {
        try {
          const res = await fetch(`/api/og-image?url=${encodeURIComponent(article.link)}`);
          if (!res.ok) return;
          const data = (await res.json()) as {imageUrl?: string | null};
          if (data.imageUrl) {
            setArticles((prev) =>
              prev.map((a) => {
                if (a.id !== article.id || a.imageUrl) return a;
                const next = {...a, imageUrl: data.imageUrl!};
                void putArticle(next);
                return next;
              })
            );
          }
        } catch {
          // Keep editorial cover plate gracefully
        }
      })
    );
  }, []);

  const mergeArticles = useCallback((existing: Article[], incoming: Article[]): Article[] => {
    const byId = new Map<string, Article>();
    for (const item of existing) {
      byId.set(item.id, item);
    }
    for (const item of incoming) {
      const prev = byId.get(item.id);
      if (prev) {
        byId.set(item.id, {
          ...item,
          isRead: prev.isRead,
          isSaved: prev.isSaved,
          isOfflineCached: prev.isOfflineCached,
          offlineCachedAt: prev.offlineCachedAt,
          imageUrl: prev.imageUrl || item.imageUrl,
          coverSpec: prev.coverSpec?.isAiDirected ? prev.coverSpec : (prev.coverSpec ?? item.coverSpec),
        });
      } else {
        byId.set(item.id, item);
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
  }, []);

  const refreshAllFeeds = useCallback(
    async (targetFeeds: FeedSource[], quiet = false) => {
      if (!navigator.onLine) {
        if (!quiet) showTransientNotice('You are offline — showing your cached edition.');
        return;
      }
      const remoteFeeds = targetFeeds.filter((f) => !f.isBuiltIn && !f.url.startsWith('xml://'));
      if (remoteFeeds.length === 0) return;

      setIsRefreshingAll(true);
      let updatedCount = 0;
      const incomingAll: Article[] = [];
      const feedUpdates = new Map<string, FeedSource>();

      await Promise.all(
        remoteFeeds.map(async (feed) => {
          try {
            const {updatedFeed, fetchedArticles} = await fetchFeedFromServer(feed);
            feedUpdates.set(feed.id, updatedFeed);
            incomingAll.push(...fetchedArticles);
            updatedCount += 1;
          } catch (err) {
            feedUpdates.set(feed.id, {
              ...feed,
              lastError: err instanceof Error ? err.message : 'Unable to reach feed.',
            });
          }
        })
      );

      setFeeds((prev) => {
        const next = prev.map((f) => feedUpdates.get(f.id) ?? f);
        void saveFeeds(next);
        return next;
      });

      if (incomingAll.length > 0) {
        setArticles((prev) => {
          const merged = mergeArticles(prev, incomingAll);
          void saveArticles(merged);
          return merged;
        });
        void hydrateMissingImages(incomingAll);
      }

      setIsRefreshingAll(false);
      await setMeta('lastSyncedAt', new Date().toISOString());
      await refreshStorageEstimate();

      if (!quiet) {
        if (updatedCount > 0) {
          showTransientNotice(`Refreshed ${updatedCount} ${updatedCount === 1 ? 'publication' : 'publications'}.`);
        } else {
          showTransientNotice('Live feeds could not be reached right now — showing cached stories.');
        }
      }
    },
    [fetchFeedFromServer, hydrateMissingImages, mergeArticles, refreshStorageEstimate, showTransientNotice]
  );

  // Hydrate from IndexedDB on boot, then refresh live RSS feeds silently
  useEffect(() => {
    let active = true;
    (async () => {
      const [storedFeeds, storedArticles, storedTopics] = await Promise.all([
        loadFeeds(),
        loadArticles(),
        getMeta<string[]>('userTopics'),
      ]);

      if (!active) return;

      const preloadedSet = new Set<string>(PRELOADED_FEED_IDS);
      const feedsToPurge = new Set<string>();
      for (const feed of storedFeeds) {
        if (preloadedSet.has(feed.id) || feed.isBuiltIn) {
          feedsToPurge.add(feed.id);
        }
      }
      for (const article of storedArticles) {
        if (preloadedSet.has(article.feedId)) {
          feedsToPurge.add(article.feedId);
        }
      }

      if (feedsToPurge.size > 0) {
        await Promise.all(
          Array.from(feedsToPurge).map((feedId) => purgeFeedAndArticles(feedId))
        );
      }

      const initialFeeds = storedFeeds.filter(
        (f) => !preloadedSet.has(f.id) && !f.isBuiltIn
      );
      const initialArticles = storedArticles.filter((a) => !preloadedSet.has(a.feedId));

      if (feedsToPurge.size > 0) {
        await saveFeeds(initialFeeds);
      }

      setFeeds(initialFeeds);
      setArticles(initialArticles);
      if (Array.isArray(storedTopics)) {
        setUserTopics(storedTopics);
      }
      setHydrated(true);
      await refreshStorageEstimate();

      if (navigator.onLine && initialFeeds.length > 0) {
        void refreshAllFeeds(initialFeeds, true);
      }
    })();

    return () => {
      active = false;
    };
  }, [refreshAllFeeds, refreshStorageEstimate]);

  const handleRefreshSingleFeed = async (feed: FeedSource) => {
    if (!isOnline) {
      showTransientNotice('Reconnect to refresh live publications.');
      return;
    }
    setRefreshingFeedId(feed.id);
    try {
      const {updatedFeed, fetchedArticles} = await fetchFeedFromServer(feed);
      setFeeds((prev) => {
        const next = prev.map((f) => (f.id === feed.id ? updatedFeed : f));
        void saveFeeds(next);
        return next;
      });
      setArticles((prev) => {
        const merged = mergeArticles(prev, fetchedArticles);
        void saveArticles(merged);
        return merged;
      });
      void hydrateMissingImages(fetchedArticles);
      showTransientNotice(`Updated ${updatedFeed.name}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to refresh feed.';
      setFeeds((prev) => {
        const next = prev.map((f) => (f.id === feed.id ? {...f, lastError: msg} : f));
        void saveFeeds(next);
        return next;
      });
      showTransientNotice(`${feed.name}: ${msg}`);
    } finally {
      setRefreshingFeedId(null);
      await refreshStorageEstimate();
    }
  };

  const handleAddFeed = async (url: string, topics: string[]) => {
    const tempId = `feed-${Date.now().toString(36)}`;
    const primaryTopic = topics[0] || 'General';
    const draft: FeedSource = {
      id: tempId,
      name: '',
      url,
      siteUrl: url,
      category: primaryTopic,
      topics,
    };

    const {updatedFeed, fetchedArticles} = await fetchFeedFromServer(draft);
    const finalizedFeed: FeedSource = {
      ...updatedFeed,
      name: updatedFeed.name || new URL(url).hostname,
      topics,
    };

    if (topics.length > 0) {
      setUserTopics((prev) => {
        const seen = new Set(prev.map((t) => t.toLowerCase()));
        const next = [...prev];
        for (const topic of topics) {
          if (!seen.has(topic.toLowerCase())) {
            seen.add(topic.toLowerCase());
            next.push(topic);
          }
        }
        void setMeta('userTopics', next);
        return next;
      });
    }

    setFeeds((prev) => {
      const next = [...prev, finalizedFeed];
      void saveFeeds(next);
      return next;
    });
    setArticles((prev) => {
      const merged = mergeArticles(prev, fetchedArticles);
      void saveArticles(merged);
      return merged;
    });
    void hydrateMissingImages(fetchedArticles);
    setActiveSection('latest');
    setActiveCategory('All');
    showTransientNotice(`Subscribed to ${finalizedFeed.name}.`);
    await refreshStorageEstimate();
  };

  const handleUploadXml = async (file: File, topics: string[]) => {
    const MAX_XML_BYTES = 5_000_000;
    if (file.size > MAX_XML_BYTES) {
      throw new Error('XML file is too large (maximum 5 MB).');
    }

    const xmlText = await file.text();
    const parsed = parseUploadedXml(xmlText, file.name);

    const mergeUserTopics = (incomingTopics: string[]) => {
      if (incomingTopics.length === 0) return;
      setUserTopics((prev) => {
        const seen = new Set(prev.map((t) => t.toLowerCase()));
        const next = [...prev];
        for (const topic of incomingTopics) {
          if (!seen.has(topic.toLowerCase())) {
            seen.add(topic.toLowerCase());
            next.push(topic);
          }
        }
        void setMeta('userTopics', next);
        return next;
      });
    };

    if (parsed.kind === 'feed') {
      const nowIso = new Date().toISOString();
      const feedId = `feed-xml-${Date.now().toString(36)}`;
      const primaryTopic = topics[0] || 'Uploaded';
      const newFeed: FeedSource = {
        id: feedId,
        name: parsed.title,
        url: `xml://${file.name}`,
        siteUrl: parsed.siteUrl,
        category: primaryTopic,
        topics,
        description: parsed.description,
        lastFetchedAt: nowIso,
      };

      const mappedArticles: Article[] = parsed.articles.map((item) => ({
        id: item.id,
        feedId,
        feedName: newFeed.name,
        category: topics[0] || item.categories[0] || primaryTopic,
        title: item.title,
        link: item.link,
        author: item.author || newFeed.name,
        publishedAt: item.publishedAt,
        excerpt: item.excerpt,
        contentHtml: item.contentHtml,
        imageUrl: item.imageUrl,
        coverSpec: item.imageUrl
          ? undefined
          : buildFallbackCoverSpec(item.title, topics[0] || item.categories[0] || primaryTopic),
        categories: Array.from(new Set([...topics, ...item.categories])),
        readTimeMinutes: item.readTimeMinutes,
        isOfflineCached: true,
        offlineCachedAt: nowIso,
      }));

      mergeUserTopics(topics);

      setFeeds((prev) => {
        const next = [...prev, newFeed];
        void saveFeeds(next);
        return next;
      });
      setArticles((prev) => {
        const merged = mergeArticles(prev, mappedArticles);
        void saveArticles(merged);
        return merged;
      });
      if (navigator.onLine) {
        void hydrateMissingImages(mappedArticles);
      }
      setActiveSection('latest');
      setActiveCategory('All');
      showTransientNotice(
        `Imported ${mappedArticles.length} ${mappedArticles.length === 1 ? 'story' : 'stories'} from ${file.name}.`
      );
      await refreshStorageEstimate();
      return;
    }

    // OPML subscription list
    const existingLower = new Set(feeds.map((f) => f.url.toLowerCase()));
    const candidates = parsed.feeds.filter((entry) => !existingLower.has(entry.url.toLowerCase()));
    if (candidates.length === 0) {
      throw new Error('All feeds in this OPML file are already in your subscriptions.');
    }

    mergeUserTopics(topics);

    const limited = candidates.slice(0, 20);
    const addedFeeds: FeedSource[] = [];
    const incomingArticles: Article[] = [];

    await Promise.all(
      limited.map(async (entry, idx) => {
        const primaryTopic = topics[0] || entry.folder || 'General';
        const draft: FeedSource = {
          id: `feed-opml-${Date.now().toString(36)}-${idx}`,
          name: entry.title,
          url: entry.url,
          siteUrl: entry.siteUrl || entry.url,
          category: primaryTopic,
          topics,
        };
        try {
          const {updatedFeed, fetchedArticles} = await fetchFeedFromServer(draft);
          addedFeeds.push({...updatedFeed, name: updatedFeed.name || entry.title, topics});
          incomingArticles.push(...fetchedArticles);
        } catch (err) {
          addedFeeds.push({
            ...draft,
            lastError: err instanceof Error ? err.message : 'Unable to reach feed.',
          });
        }
      })
    );

    setFeeds((prev) => {
      const next = [...prev, ...addedFeeds];
      void saveFeeds(next);
      return next;
    });
    if (incomingArticles.length > 0) {
      setArticles((prev) => {
        const merged = mergeArticles(prev, incomingArticles);
        void saveArticles(merged);
        return merged;
      });
      void hydrateMissingImages(incomingArticles);
    }

    setActiveSection('latest');
    setActiveCategory('All');
    const syncedCount = addedFeeds.filter((f) => !f.lastError).length;
    showTransientNotice(
      `Imported ${addedFeeds.length} ${addedFeeds.length === 1 ? 'feed' : 'feeds'} from ${file.name}${syncedCount < addedFeeds.length ? ` (${syncedCount} synced)` : ''}.`
    );
    await refreshStorageEstimate();
  };

  const handleRemoveFeed = (feedId: string) => {
    setFeeds((prev) => {
      const next = prev.filter((f) => f.id !== feedId);
      void saveFeeds(next);
      return next;
    });
    setArticles((prev) =>
      prev.filter((a) => a.feedId !== feedId || a.isSaved || a.isOfflineCached)
    );
    void deleteArticlesByFeed(feedId);
    showTransientNotice('Publication removed.');
  };

  const handleToggleSave = (articleId: string) => {
    setArticles((prev) =>
      prev.map((a) => {
        if (a.id !== articleId) return a;
        const nextSaved = !a.isSaved;
        const next: Article = {
          ...a,
          isSaved: nextSaved,
          // Bookmarking also caches locally for effortless offline reading
          isOfflineCached: nextSaved ? true : a.isOfflineCached,
          offlineCachedAt: nextSaved ? new Date().toISOString() : a.offlineCachedAt,
        };
        void putArticle(next);
        return next;
      })
    );
  };

  const handleToggleOffline = (articleId: string) => {
    setArticles((prev) =>
      prev.map((a) => {
        if (a.id !== articleId) return a;
        const nextOffline = !a.isOfflineCached;
        const next: Article = {
          ...a,
          isOfflineCached: nextOffline,
          offlineCachedAt: nextOffline ? new Date().toISOString() : undefined,
        };
        void putArticle(next);
        return next;
      })
    );
    void refreshStorageEstimate();
  };

  const handleOpenArticle = (article: Article) => {
    setSelectedArticleId(article.id);
    setCoverError(null);
    if (!article.isRead) {
      setArticles((prev) =>
        prev.map((a) => {
          if (a.id !== article.id) return a;
          const next = {...a, isRead: true};
          void putArticle(next);
          return next;
        })
      );
    }
  };

  const handleArtDirectCover = async (article: Article) => {
    setIsGeneratingCover(true);
    setCoverError(null);
    try {
      const response = await fetch('/api/generate-cover', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          title: article.title,
          excerpt: article.excerpt,
          category: article.category,
        }),
      });
      const rawText = await response.text();
      let data: {spec?: CoverArtworkSpec; error?: string} | null = null;
      try {
        data = JSON.parse(rawText) as {spec?: CoverArtworkSpec; error?: string};
      } catch {
        throw new Error(
          response.status === 404
            ? 'Cover generator endpoint (/api/generate-cover) was not found on this deployment.'
            : `Unexpected response from cover service (HTTP ${response.status}).`
        );
      }
      if (!response.ok || !data.spec) {
        throw new Error(data.error || 'Could not generate cover artwork.');
      }

      const nextSpec: CoverArtworkSpec = {...data.spec, isAiDirected: true};
      setArticles((prev) =>
        prev.map((a) => {
          if (a.id !== article.id) return a;
          const next = {...a, coverSpec: nextSpec};
          void putArticle(next);
          return next;
        })
      );
      showTransientNotice('Updated cover artwork and saved locally.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate cover artwork.';
      setCoverError(message);
    } finally {
      setIsGeneratingCover(false);
    }
  };

  const handleClearOffline = async () => {
    await clearOfflineCache();
    setArticles((prev) =>
      prev.map((a) => ({...a, isOfflineCached: false, offlineCachedAt: undefined}))
    );
    await refreshStorageEstimate();
    showTransientNotice('Cleared offline reading cache.');
  };

  const sectionArticles = useMemo(
    () =>
      articles.filter((a) => {
        if (activeSection === 'saved' && !a.isSaved) return false;
        if (activeSection === 'offline' && !a.isOfflineCached) return false;
        return true;
      }),
    [articles, activeSection]
  );

  const matchesTopic = useCallback(
    (article: Article, topic: string): boolean => {
      const needle = topic.trim().toLowerCase();
      if (!needle) return true;
      if (article.category.trim().toLowerCase() === needle) return true;
      if ((article.categories ?? []).some((tag) => tag.trim().toLowerCase() === needle)) {
        return true;
      }
      const sourceFeed = feeds.find((f) => f.id === article.feedId);
      if (sourceFeed?.topics?.some((t) => t.trim().toLowerCase() === needle)) {
        return true;
      }
      const hay = `${article.title} ${article.excerpt}`.toLowerCase();
      return hay.includes(needle);
    },
    [feeds]
  );

  const availableTopics = useMemo(
    () =>
      userTopics.map((name) => ({
        key: name.toLowerCase(),
        name,
        count: sectionArticles.filter((a) => matchesTopic(a, name)).length,
      })),
    [userTopics, sectionArticles, matchesTopic]
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (activeCategory !== 'All') count += 1;
    if (selectedFeedFilter !== 'all') count += 1;
    if (statusFilter !== 'all') count += 1;
    if (readTimeFilter !== 'all') count += 1;
    if (coverFilter !== 'all') count += 1;
    if (sortBy !== 'newest') count += 1;
    return count;
  }, [activeCategory, selectedFeedFilter, statusFilter, readTimeFilter, coverFilter, sortBy]);

  const resetFilters = useCallback(() => {
    setSelectedFeedFilter('all');
    setStatusFilter('all');
    setReadTimeFilter('all');
    setCoverFilter('all');
    setSortBy('newest');
    setActiveCategory('All');
  }, []);

  const filteredArticles = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = sectionArticles.filter((a) => {
      if (activeCategory !== 'All' && !matchesTopic(a, activeCategory)) {
        return false;
      }
      if (selectedFeedFilter !== 'all' && a.feedId !== selectedFeedFilter) {
        return false;
      }
      if (statusFilter === 'unread' && a.isRead) return false;
      if (statusFilter === 'saved' && !a.isSaved) return false;
      if (statusFilter === 'offline' && !a.isOfflineCached) return false;
      if (readTimeFilter === 'short' && a.readTimeMinutes > 4) return false;
      if (readTimeFilter === 'long' && a.readTimeMinutes < 5) return false;
      if (coverFilter === 'photo' && !a.imageUrl) return false;
      if (coverFilter === 'illustrated' && a.imageUrl) return false;
      if (query) {
        const hay = `${a.title} ${a.excerpt} ${a.feedName} ${a.author} ${a.category} ${(a.categories ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'oldest') {
        return new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime();
      }
      if (sortBy === 'shortest') {
        return a.readTimeMinutes - b.readTimeMinutes;
      }
      if (sortBy === 'longest') {
        return b.readTimeMinutes - a.readTimeMinutes;
      }
      return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
    });
  }, [
    sectionArticles,
    activeCategory,
    selectedFeedFilter,
    statusFilter,
    readTimeFilter,
    coverFilter,
    sortBy,
    searchQuery,
    matchesTopic,
  ]);

  const articleCountsByFeed = useMemo(() => {
    const map: Record<string, number> = {};
    for (const a of articles) {
      map[a.feedId] = (map[a.feedId] ?? 0) + 1;
    }
    return map;
  }, [articles]);

  const offlineCount = useMemo(
    () => articles.filter((a) => a.isOfflineCached).length,
    [articles]
  );

  const selectedArticle = useMemo(
    () => articles.find((a) => a.id === selectedArticleId) ?? null,
    [articles, selectedArticleId]
  );

  const leadArticle = filteredArticles[0] ?? null;
  const secondaryArticles = filteredArticles.slice(1, 4);
  const gridArticles = filteredArticles.slice(4, 10);
  const indexArticles = filteredArticles.slice(10, 20);

  const todayLabel = useMemo(
    () =>
      new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }),
    []
  );

  return (
    <div className="min-h-screen bg-white text-zinc-950 transition-colors duration-200 dark:bg-zinc-950 dark:text-zinc-50">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-zinc-200 bg-white/95 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-8 px-6">
          {/* Zone 1: Bold Modern Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setSelectedArticleId(null);
              setActiveSection('latest');
              setActiveCategory('All');
              window.scrollTo({top: 0, behavior: 'smooth'});
            }}
            className="font-editorial text-[26px] font-black tracking-[-0.045em] text-zinc-950 whitespace-nowrap shrink-0 cursor-pointer dark:text-white"
          >
            Folio
          </button>

          {/* Zone 2: Clean Single-Line Bold Nav Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-bold"
          >
            {SECTION_NAV.map((item) => {
              const isActive = !selectedArticle && activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedArticleId(null);
                    setActiveSection(item.id);
                    window.scrollTo({top: 0, behavior: 'smooth'});
                  }}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? 'text-zinc-950 dark:text-white'
                      : 'text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span className="absolute left-0 right-0 -bottom-[20px] h-[3px] bg-red-600 dark:bg-red-500" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <button
            type="button"
            onClick={() => setShowAddFeedModal(true)}
            className="whitespace-nowrap shrink-0 rounded-lg bg-zinc-950 px-4 py-2 text-xs font-bold text-white hover:bg-zinc-800 transition-colors cursor-pointer dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
          >
            Add Feed
          </button>
        </div>
      </header>

      {/* Mobile Compact Section Tabs */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center justify-around border-b border-zinc-200 px-3 py-2 text-xs font-bold dark:border-zinc-800"
      >
        {SECTION_NAV.map((item) => {
          const isActive = !selectedArticle && activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSelectedArticleId(null);
                setActiveSection(item.id);
              }}
              className={`px-3 py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Main Content */}
      <main>
        {selectedArticle ? (
          <ArticleReader
            article={selectedArticle}
            fontSize={fontSize}
            onChangeFontSize={setFontSize}
            onClose={() => {
              setSelectedArticleId(null);
              setCoverError(null);
            }}
            onToggleSave={handleToggleSave}
            onToggleOffline={handleToggleOffline}
            onArtDirectCover={handleArtDirectCover}
            isGeneratingCover={isGeneratingCover}
            coverError={coverError}
          />
        ) : activeSection === 'feeds' ? (
          <FeedsManager
            feeds={feeds}
            articleCounts={articleCountsByFeed}
            offlineCount={offlineCount}
            storageBytes={storageBytes}
            refreshingFeedId={refreshingFeedId}
            isRefreshingAll={isRefreshingAll}
            onRefreshFeed={handleRefreshSingleFeed}
            onRefreshAll={() => refreshAllFeeds(feeds)}
            onRemoveFeed={handleRemoveFeed}
            onClearOffline={handleClearOffline}
            onOpenAddFeed={() => setShowAddFeedModal(true)}
            onUploadXml={handleUploadXml}
          />
        ) : (
          <div className="mx-auto max-w-[1280px] px-6 pb-24">
            {/* Editorial Utility Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 py-4 dark:border-zinc-800">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                <span className="text-zinc-900 dark:text-zinc-100">{todayLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {feeds.length} {feeds.length === 1 ? 'Publication' : 'Publications'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{offlineCount} Offline</span>
                {!isOnline && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-bold text-red-600 dark:text-red-400">
                      <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Offline Mode</span>
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {searchOpen ? (
                  <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 dark:border-zinc-700 dark:bg-zinc-900">
                    <Search className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
                    <input
                      type="search"
                      autoFocus
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search stories…"
                      aria-label="Search stories"
                      className="ml-2 w-44 bg-transparent text-xs font-semibold text-zinc-950 caret-zinc-950 placeholder:text-zinc-400 focus:outline-none dark:text-white dark:caret-white dark:placeholder:text-zinc-400"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        setSearchQuery('');
                      }}
                      aria-label="Close search"
                      className="ml-1 text-zinc-500 hover:text-zinc-950 cursor-pointer dark:text-zinc-400 dark:hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    aria-label="Search stories"
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 transition-colors cursor-pointer dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
                  >
                    <Search className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Search</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setFilterOpen((prev) => !prev)}
                  aria-expanded={filterOpen}
                  aria-label="Filter stories"
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                    filterOpen || activeFilterCount > 0
                      ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                      : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    Filter{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void refreshAllFeeds(feeds)}
                  disabled={isRefreshingAll}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 transition-colors disabled:opacity-50 cursor-pointer dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingAll ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span className="hidden sm:inline">{isRefreshingAll ? 'Syncing…' : 'Refresh'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 transition-colors cursor-pointer dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
                >
                  {theme === 'dark' ? (
                    <>
                      <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Light</span>
                    </>
                  ) : (
                    <>
                      <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Dark</span>
                    </>
                  )}
                </button>

                <PWAInstallButton />
              </div>
            </div>

            {/* Expandable Filter Panel */}
            {filterOpen && (
              <div className="border-b border-zinc-200 bg-zinc-50 px-5 py-5 dark:border-zinc-800 dark:bg-zinc-900">
                <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                  <div>
                    <label
                      htmlFor="filter-topic"
                      className="block text-xs font-bold text-zinc-700 dark:text-zinc-300"
                    >
                      Topic
                    </label>
                    <select
                      id="filter-topic"
                      value={activeCategory}
                      onChange={(e) => setActiveCategory(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-950 focus:border-red-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white dark:focus:border-red-500"
                    >
                      <option value="All">
                        {availableTopics.length > 0 ? 'All Topics' : 'No custom topics yet'}
                      </option>
                      {availableTopics.map((topic) => (
                        <option key={topic.key} value={topic.name}>
                          {topic.name} ({topic.count})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="filter-feed"
                      className="block text-xs font-bold text-zinc-700 dark:text-zinc-300"
                    >
                      Publication
                    </label>
                    <select
                      id="filter-feed"
                      value={selectedFeedFilter}
                      onChange={(e) => setSelectedFeedFilter(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-950 focus:border-red-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white dark:focus:border-red-500"
                    >
                      <option value="all">All Publications</option>
                      {feeds.map((feed) => (
                        <option key={feed.id} value={feed.id}>
                          {feed.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="text-xs font-bold text-zinc-700 dark:text-zinc-300">Status</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {(
                        [
                          {id: 'all', label: 'All'},
                          {id: 'unread', label: 'Unread'},
                          {id: 'saved', label: 'Saved'},
                          {id: 'offline', label: 'Offline'},
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setStatusFilter(opt.id)}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            statusFilter === opt.id
                              ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                              : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-100 dark:bg-zinc-950 dark:text-zinc-300 dark:border-zinc-800 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-bold text-zinc-700 dark:text-zinc-300">Read Time</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {(
                        [
                          {id: 'all', label: 'Any'},
                          {id: 'short', label: '≤ 4 min'},
                          {id: 'long', label: '5+ min'},
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setReadTimeFilter(opt.id)}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            readTimeFilter === opt.id
                              ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                              : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-100 dark:bg-zinc-950 dark:text-zinc-300 dark:border-zinc-800 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-bold text-zinc-700 dark:text-zinc-300">Cover Type</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {(
                        [
                          {id: 'all', label: 'All'},
                          {id: 'photo', label: 'Photo'},
                          {id: 'illustrated', label: 'Illustrated'},
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCoverFilter(opt.id)}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            coverFilter === opt.id
                              ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                              : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-100 dark:bg-zinc-950 dark:text-zinc-300 dark:border-zinc-800 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="filter-sort"
                      className="block text-xs font-bold text-zinc-700 dark:text-zinc-300"
                    >
                      Sort By
                    </label>
                    <select
                      id="filter-sort"
                      value={sortBy}
                      onChange={(e) =>
                        setSortBy(e.target.value as 'newest' | 'oldest' | 'shortest' | 'longest')
                      }
                      className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-950 focus:border-red-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-white dark:focus:border-red-500"
                    >
                      <option value="newest">Newest First</option>
                      <option value="oldest">Oldest First</option>
                      <option value="shortest">Shortest Read</option>
                      <option value="longest">Longest Read</option>
                    </select>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 pt-3.5 text-xs dark:border-zinc-800">
                  <span className="font-semibold text-zinc-600 tabular-nums dark:text-zinc-400">
                    {filteredArticles.length}{' '}
                    {filteredArticles.length === 1 ? 'story' : 'stories'} matching
                  </span>
                  <div className="flex items-center gap-4">
                    {(activeFilterCount > 0 || activeCategory !== 'All') && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="font-bold text-red-600 hover:underline underline-offset-4 cursor-pointer dark:text-red-400"
                      >
                        Reset Filters
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFilterOpen(false)}
                      className="font-bold text-zinc-950 hover:underline underline-offset-4 cursor-pointer dark:text-white"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* User Topics Filter Bar (hidden until the user adds custom topics) */}
            {availableTopics.length > 0 && (
              <div
                className="flex items-center gap-1.5 overflow-x-auto border-b border-zinc-200 py-3 dark:border-zinc-800"
                role="tablist"
                aria-label="Filter articles by your topics"
              >
                <span className="mr-1 whitespace-nowrap shrink-0 text-xs font-bold text-zinc-400 dark:text-zinc-500">
                  Your Topics
                </span>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === 'All'}
                  onClick={() => setActiveCategory('All')}
                  className={`whitespace-nowrap shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                    activeCategory === 'All'
                      ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                      : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white'
                  }`}
                >
                  All
                </button>
                {availableTopics.map((topic) => {
                  const active = activeCategory.toLowerCase() === topic.key;
                  return (
                    <button
                      key={topic.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveCategory(active ? 'All' : topic.name)}
                      className={`whitespace-nowrap shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-red-600 text-white dark:bg-red-500 dark:text-white'
                          : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white'
                      }`}
                    >
                      {topic.name}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Section Title for Saved / Offline Views */}
            {activeSection !== 'latest' && (
              <div className="border-b-2 border-zinc-950 pt-10 pb-6 dark:border-white">
                <h1 className="font-editorial text-4xl font-black tracking-tight text-zinc-950 dark:text-white md:text-5xl">
                  {activeSection === 'saved' ? 'Saved Stories' : 'Offline Reading Room'}
                </h1>
                <p className="mt-2 text-sm font-medium text-zinc-600 dark:text-zinc-400">
                  {activeSection === 'saved'
                    ? 'Articles bookmarked for later reading, cached automatically on this device.'
                    : 'Stories stored locally on this device so you can read anytime without a connection.'}
                </p>
              </div>
            )}

            {/* Transient feedback notice */}
            {statusNotice && (
              <div
                className="mt-5 flex items-center justify-between rounded-lg border border-zinc-200 bg-zinc-100 px-4 py-2.5 text-xs font-semibold text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                role="status"
              >
                <span>{statusNotice}</span>
                <button
                  type="button"
                  onClick={() => setStatusNotice(null)}
                  aria-label="Dismiss message"
                  className="ml-4 text-zinc-500 hover:text-zinc-950 cursor-pointer dark:text-zinc-400 dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Empty / Loading State */}
            {hydrated && filteredArticles.length === 0 ? (
              <div className="py-24 text-center">
                {activeSection === 'latest' &&
                isRefreshingAll &&
                !searchQuery &&
                activeFilterCount === 0 &&
                activeCategory === 'All' ? (
                  <>
                    <RefreshCw
                      className="mx-auto mb-4 h-6 w-6 animate-spin text-red-600 dark:text-red-400"
                      aria-hidden="true"
                    />
                    <h2 className="font-editorial text-3xl font-black text-zinc-950 dark:text-white">
                      Fetching your latest edition…
                    </h2>
                    <p className="mx-auto mt-2 max-w-md text-sm font-medium text-zinc-600 dark:text-zinc-400">
                      Loading fresh stories from your subscribed RSS feeds.
                    </p>
                  </>
                ) : (
                  <>
                    <h2 className="font-editorial text-3xl font-black text-zinc-950 dark:text-white">
                      {searchQuery || activeFilterCount > 0 || activeCategory !== 'All'
                        ? 'No stories matched your filters'
                        : activeSection === 'saved'
                          ? 'Your reading list is empty'
                          : activeSection === 'offline'
                            ? 'No stories cached offline yet'
                            : 'No articles yet'}
                    </h2>
                    <p className="mx-auto mt-2 max-w-md text-sm font-medium text-zinc-600 dark:text-zinc-400">
                      {searchQuery || activeFilterCount > 0 || activeCategory !== 'All'
                        ? 'Try adjusting or clearing your active filters to see more stories.'
                        : activeSection === 'latest'
                          ? feeds.length === 0
                            ? 'Add an RSS feed or upload an XML file to start reading.'
                            : 'Refresh your subscriptions or add another feed to pull in live stories.'
                          : 'Open any story from the front page and bookmark or save it offline.'}
                    </p>
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                      {searchQuery || activeFilterCount > 0 || activeCategory !== 'All' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setSearchOpen(false);
                            resetFilters();
                            setActiveSection('latest');
                          }}
                          className="rounded-lg bg-zinc-950 px-5 py-2.5 text-xs font-bold text-white hover:bg-zinc-800 transition-colors cursor-pointer dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                        >
                          Clear Filters
                        </button>
                      ) : activeSection === 'latest' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowAddFeedModal(true)}
                            className="rounded-lg bg-zinc-950 px-5 py-2.5 text-xs font-bold text-white hover:bg-zinc-800 transition-colors cursor-pointer dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                          >
                            Add Feed
                          </button>
                          {feeds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => void refreshAllFeeds(feeds)}
                              disabled={isRefreshingAll}
                              className="rounded-lg border border-zinc-300 px-5 py-2.5 text-xs font-bold text-zinc-900 hover:bg-zinc-100 transition-colors disabled:opacity-50 cursor-pointer dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800"
                            >
                              Refresh Feeds
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActiveSection('latest')}
                          className="rounded-lg bg-zinc-950 px-5 py-2.5 text-xs font-bold text-white hover:bg-zinc-800 transition-colors cursor-pointer dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                        >
                          Browse Front Page
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <>
                {/* Tier 1: Bold Modern Lead Story Hero */}
                {leadArticle && (
                  <section className="py-8 lg:py-10">
                    <div className="group grid items-stretch gap-8 rounded-2xl bg-zinc-50 p-5 sm:p-7 lg:grid-cols-12 lg:gap-10 lg:p-8 dark:bg-zinc-900">
                      <button
                        type="button"
                        onClick={() => handleOpenArticle(leadArticle)}
                        className="lg:col-span-7 block w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 rounded-xl"
                      >
                        <ArticleCover
                          title={leadArticle.title}
                          category={leadArticle.category}
                          imageUrl={leadArticle.imageUrl}
                          coverSpec={leadArticle.coverSpec}
                          aspectClassName="aspect-[16/10] lg:h-full lg:min-h-[420px]"
                          showPlateCaption={!leadArticle.imageUrl}
                          priority
                        />
                      </button>

                      <div className="lg:col-span-5 flex flex-col justify-between py-1">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-zinc-500 dark:text-zinc-400">
                            <span className="text-red-600 dark:text-red-400">
                              {leadArticle.category}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-zinc-900 dark:text-zinc-100">{leadArticle.feedName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{formatRelativeDate(leadArticle.publishedAt)}</span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleOpenArticle(leadArticle)}
                            className="mt-4 block text-left cursor-pointer focus-visible:outline-none"
                          >
                            <h1 className="font-editorial headline-balance text-[clamp(2rem,3.4vw,3.1rem)] font-black leading-[1.03] tracking-[-0.035em] text-zinc-950 group-hover:text-red-600 transition-colors dark:text-white dark:group-hover:text-red-400">
                              {leadArticle.title}
                            </h1>
                          </button>

                          <p className="mt-5 text-[15.5px] font-medium leading-relaxed text-zinc-600 dark:text-zinc-300">
                            {leadArticle.excerpt}
                          </p>
                        </div>

                        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-200 pt-5 dark:border-zinc-800">
                          <div className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                            <span className="font-bold text-zinc-950 dark:text-zinc-100">By {leadArticle.author}</span>
                            <span className="mx-2" aria-hidden="true">·</span>
                            <span className="tabular-nums">{leadArticle.readTimeMinutes} min read</span>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleOffline(leadArticle.id)}
                              aria-label={
                                leadArticle.isOfflineCached ? 'Remove from offline storage' : 'Save for offline reading'
                              }
                              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                                leadArticle.isOfflineCached
                                  ? 'text-red-600 bg-red-600/10 dark:text-red-400 dark:bg-red-500/15'
                                  : 'text-zinc-600 hover:bg-zinc-200 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white'
                              }`}
                            >
                              <CloudDownload className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleSave(leadArticle.id)}
                              aria-label={leadArticle.isSaved ? 'Remove bookmark' : 'Bookmark story'}
                              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                                leadArticle.isSaved
                                  ? 'text-zinc-950 bg-zinc-200 dark:text-white dark:bg-zinc-700'
                                  : 'text-zinc-600 hover:bg-zinc-200 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-white'
                              }`}
                            >
                              <Bookmark
                                className="w-4 h-4"
                                fill={leadArticle.isSaved ? 'currentColor' : 'none'}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenArticle(leadArticle)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-4 py-2 text-xs font-bold text-white hover:bg-red-600 transition-colors cursor-pointer whitespace-nowrap dark:bg-white dark:text-zinc-950 dark:hover:bg-red-500 dark:hover:text-white"
                            >
                              <span>Read Story</span>
                              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                {/* Tier 2: Secondary Features (3-column modern bold grid) */}
                {secondaryArticles.length > 0 && (
                  <section className="pt-8 pb-14">
                    <div className="mb-8 flex items-baseline justify-between gap-4 border-t-2 border-zinc-950 pt-4 dark:border-white">
                      <h2 className="font-editorial text-2xl font-black tracking-tight text-zinc-950 dark:text-white">
                        Featured Dispatches
                      </h2>
                      <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400 tabular-nums">
                        {secondaryArticles.length} selected
                      </span>
                    </div>

                    <div className="grid gap-x-8 gap-y-12 md:grid-cols-3">
                      {secondaryArticles.map((article) => (
                        <article
                          key={article.id}
                          className={`group flex flex-col ${article.isRead ? 'opacity-80' : ''}`}
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenArticle(article)}
                            className="block w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 rounded-xl"
                          >
                            <ArticleCover
                              title={article.title}
                              category={article.category}
                              imageUrl={article.imageUrl}
                              coverSpec={article.coverSpec}
                              aspectClassName="aspect-[4/3]"
                              showPlateCaption={!article.imageUrl}
                            />
                          </button>

                          <div className="mt-4 flex items-center gap-2 text-xs font-bold text-zinc-500 dark:text-zinc-400">
                            <span className="text-red-600 dark:text-red-400">
                              {article.category}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate text-zinc-900 dark:text-zinc-200">{article.feedName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="whitespace-nowrap tabular-nums">
                              {formatRelativeDate(article.publishedAt)}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleOpenArticle(article)}
                            className="mt-2 block text-left cursor-pointer focus-visible:outline-none"
                          >
                            <h3 className="font-editorial headline-balance text-xl font-extrabold leading-[1.18] tracking-[-0.02em] text-zinc-950 group-hover:text-red-600 transition-colors dark:text-white dark:group-hover:text-red-400">
                              {article.title}
                            </h3>
                          </button>

                          <p className="mt-2.5 line-clamp-3 text-sm font-medium leading-relaxed text-zinc-600 dark:text-zinc-400">
                            {article.excerpt}
                          </p>

                          <div className="mt-auto flex items-center justify-between pt-4 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                            <span className="tabular-nums">
                              {article.readTimeMinutes} min read
                              {article.isOfflineCached ? ' · Offline' : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleToggleSave(article.id)}
                              aria-label={article.isSaved ? 'Remove bookmark' : 'Bookmark story'}
                              className="p-1 text-zinc-500 hover:text-zinc-950 transition-colors cursor-pointer dark:text-zinc-400 dark:hover:text-white"
                            >
                              <Bookmark
                                className="w-4 h-4"
                                fill={article.isSaved ? 'currentColor' : 'none'}
                              />
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {/* Tier 3: Grid Stories + Bold Numbered Editorial Index */}
                {gridArticles.length > 0 && (
                  <section className="pt-2">
                    <div className="grid gap-12 lg:grid-cols-12">
                      <div className={indexArticles.length > 0 ? 'lg:col-span-8' : 'lg:col-span-12'}>
                        <h2 className="font-editorial mb-8 border-t-2 border-zinc-950 pt-4 text-2xl font-black tracking-tight text-zinc-950 dark:border-white dark:text-white">
                          Latest from the Desk
                        </h2>

                        <div
                          className={`grid gap-x-8 gap-y-12 ${
                            indexArticles.length > 0 ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'
                          }`}
                        >
                          {gridArticles.map((article) => (
                            <article
                              key={article.id}
                              className={`group flex flex-col ${article.isRead ? 'opacity-80' : ''}`}
                            >
                              <button
                                type="button"
                                onClick={() => handleOpenArticle(article)}
                                className="block w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 rounded-xl"
                              >
                                <ArticleCover
                                  title={article.title}
                                  category={article.category}
                                  imageUrl={article.imageUrl}
                                  coverSpec={article.coverSpec}
                                  aspectClassName="aspect-[4/3]"
                                  showPlateCaption={!article.imageUrl}
                                />
                              </button>

                              <div className="mt-3.5 flex items-center gap-2 text-xs font-bold text-zinc-500 dark:text-zinc-400">
                                <span className="text-red-600 dark:text-red-400">
                                  {article.category}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="truncate text-zinc-900 dark:text-zinc-200">{article.feedName}</span>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleOpenArticle(article)}
                                className="mt-2 block text-left cursor-pointer focus-visible:outline-none"
                              >
                                <h3 className="font-editorial headline-balance text-lg font-extrabold leading-[1.2] tracking-[-0.02em] text-zinc-950 group-hover:text-red-600 transition-colors dark:text-white dark:group-hover:text-red-400">
                                  {article.title}
                                </h3>
                              </button>

                              <p className="mt-2 line-clamp-2 text-sm font-medium leading-relaxed text-zinc-600 dark:text-zinc-400">
                                {article.excerpt}
                              </p>

                              <div className="mt-auto flex items-center justify-between pt-3.5 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                                <span className="tabular-nums">
                                  {formatRelativeDate(article.publishedAt)} · {article.readTimeMinutes} min
                                  {article.isOfflineCached ? ' · Offline' : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleToggleSave(article.id)}
                                  aria-label={article.isSaved ? 'Remove bookmark' : 'Bookmark story'}
                                  className="p-1 text-zinc-500 hover:text-zinc-950 transition-colors cursor-pointer dark:text-zinc-400 dark:hover:text-white"
                                >
                                  <Bookmark
                                    className="w-4 h-4"
                                    fill={article.isSaved ? 'currentColor' : 'none'}
                                  />
                                </button>
                              </div>
                            </article>
                          ))}
                        </div>
                      </div>

                      {indexArticles.length > 0 && (
                        <aside className="lg:col-span-4">
                          <h2 className="font-editorial mb-6 border-t-2 border-zinc-950 pt-4 text-2xl font-black tracking-tight text-zinc-950 dark:border-white dark:text-white">
                            In This Edition
                          </h2>
                          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                            {indexArticles.map((article, idx) => (
                              <article
                                key={article.id}
                                className={`group py-4 first:pt-0 ${article.isRead ? 'opacity-75' : ''}`}
                              >
                                <div className="flex items-start gap-3.5">
                                  <span className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-red-600 dark:text-red-400">
                                    {String(idx + 1).padStart(2, '0')}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-bold text-zinc-500 dark:text-zinc-400">
                                      <span className="text-zinc-800 dark:text-zinc-300">{article.feedName}</span>
                                      <span className="mx-1.5" aria-hidden="true">·</span>
                                      <span className="tabular-nums font-semibold">
                                        {formatRelativeDate(article.publishedAt)}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenArticle(article)}
                                      className="mt-1 block text-left cursor-pointer"
                                    >
                                      <h3 className="font-editorial text-[16px] font-extrabold leading-snug text-zinc-950 group-hover:text-red-600 transition-colors dark:text-white dark:group-hover:text-red-400">
                                        {article.title}
                                      </h3>
                                    </button>
                                  </div>
                                </div>
                              </article>
                            ))}
                          </div>
                        </aside>
                      )}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        )}
      </main>

      {/* Modern Footer */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-6 py-8 text-xs font-bold text-zinc-500 dark:text-zinc-400">
          <div className="flex items-center gap-3">
            <span className="font-editorial text-lg font-black tracking-tight text-zinc-950 dark:text-white">
              Folio
            </span>
            <span aria-hidden="true">·</span>
            <span>Modern RSS Magazine</span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => {
                setSelectedArticleId(null);
                setActiveSection('offline');
                window.scrollTo({top: 0, behavior: 'smooth'});
              }}
              className="hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer"
            >
              Offline Archive
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedArticleId(null);
                setActiveSection('feeds');
                window.scrollTo({top: 0, behavior: 'smooth'});
              }}
              className="hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer"
            >
              Manage Feeds
            </button>
          </div>
        </div>
      </footer>

      {showAddFeedModal && (
        <AddFeedModal
          existingUrls={feeds.map((f) => f.url)}
          existingTopics={userTopics}
          onAdd={handleAddFeed}
          onUploadXml={handleUploadXml}
          onClose={() => setShowAddFeedModal(false)}
        />
      )}
    </div>
  );
}
