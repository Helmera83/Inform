import type {Article, FeedSource} from '../types';

const DB_NAME = 'folio-rss-reader-db';
const DB_VERSION = 1;
const STORE_FEEDS = 'feeds';
const STORE_ARTICLES = 'articles';
const STORE_META = 'meta';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_FEEDS)) {
        db.createObjectStore(STORE_FEEDS, {keyPath: 'id'});
      }
      if (!db.objectStoreNames.contains(STORE_ARTICLES)) {
        const store = db.createObjectStore(STORE_ARTICLES, {keyPath: 'id'});
        store.createIndex('publishedAt', 'publishedAt', {unique: false});
        store.createIndex('feedId', 'feedId', {unique: false});
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, {keyPath: 'key'});
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = executor(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB transaction failed'));
        tx.oncomplete = () => db.close();
      })
  );
}

export async function loadFeeds(): Promise<FeedSource[]> {
  try {
    return await runTx<FeedSource[]>(STORE_FEEDS, 'readonly', (store) => store.getAll());
  } catch {
    return [];
  }
}

export async function saveFeeds(feeds: FeedSource[]): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FEEDS, 'readwrite');
      const store = tx.objectStore(STORE_FEEDS);
      store.clear();
      for (const feed of feeds) {
        store.put(feed);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to save feeds'));
      };
    });
  } catch {
    // Graceful fallback if storage quota is blocked
  }
}

export async function loadArticles(): Promise<Article[]> {
  try {
    const list = await runTx<Article[]>(STORE_ARTICLES, 'readonly', (store) => store.getAll());
    return list.sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function saveArticles(articles: Article[]): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ARTICLES, 'readwrite');
      const store = tx.objectStore(STORE_ARTICLES);
      for (const article of articles) {
        store.put(article);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to save articles'));
      };
    });
  } catch {
    // Ignore storage failures
  }
}

export async function putArticle(article: Article): Promise<void> {
  try {
    await runTx(STORE_ARTICLES, 'readwrite', (store) => store.put(article));
  } catch {
    // Ignore storage failures
  }
}

export async function deleteArticlesByFeed(feedId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ARTICLES, 'readwrite');
      const store = tx.objectStore(STORE_ARTICLES);
      const req = store.getAll();
      req.onsuccess = () => {
        const all = (req.result as Article[]) ?? [];
        for (const item of all) {
          // Keep articles the user explicitly saved or cached offline
          if (item.feedId === feedId && !item.isSaved && !item.isOfflineCached) {
            store.delete(item.id);
          }
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to delete feed articles'));
      };
    });
  } catch {
    // Ignore
  }
}

export async function clearOfflineCache(): Promise<void> {
  try {
    const all = await loadArticles();
    const updated = all.map((a) =>
      a.isOfflineCached ? {...a, isOfflineCached: false, offlineCachedAt: undefined} : a
    );
    await saveArticles(updated);
  } catch {
    // Ignore
  }
}

export async function purgeFeedAndArticles(feedId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_FEEDS, STORE_ARTICLES], 'readwrite');
      tx.objectStore(STORE_FEEDS).delete(feedId);
      const articleStore = tx.objectStore(STORE_ARTICLES);
      const req = articleStore.getAll();
      req.onsuccess = () => {
        const all = (req.result as Article[]) ?? [];
        for (const item of all) {
          if (item.feedId === feedId) {
            articleStore.delete(item.id);
          }
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to purge placeholder feed data'));
      };
    });
  } catch {
    // Ignore
  }
}

export async function getMeta<T>(key: string): Promise<T | null> {
  try {
    const result = await runTx<{key: string; value: T} | undefined>(
      STORE_META,
      'readonly',
      (store) => store.get(key)
    );
    return result?.value ?? null;
  } catch {
    return null;
  }
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  try {
    await runTx(STORE_META, 'readwrite', (store) => store.put({key, value}));
  } catch {
    // Ignore
  }
}

export async function estimateStorageBytes(): Promise<number | null> {
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      return estimate.usage ?? null;
    } catch {
      return null;
    }
  }
  return null;
}
