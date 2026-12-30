export type CoverMotif = 'horizon' | 'arch' | 'orbit' | 'monolith' | 'grid' | 'waves';

export interface CoverArtworkSpec {
  background: string;
  primary: string;
  secondary: string;
  accent: string;
  motif: CoverMotif;
  focalX: number;
  focalY: number;
  rotation: number;
  caption: string;
  isAiDirected?: boolean;
}

export interface FeedSource {
  id: string;
  name: string;
  url: string;
  siteUrl: string;
  category: string;
  topics?: string[];
  description?: string;
  isBuiltIn?: boolean;
  lastFetchedAt?: string;
  lastError?: string;
}

export interface Article {
  id: string;
  feedId: string;
  feedName: string;
  category: string;
  title: string;
  link: string;
  author: string;
  publishedAt: string;
  excerpt: string;
  contentHtml: string;
  imageUrl?: string;
  imageCaption?: string;
  coverSpec?: CoverArtworkSpec;
  categories: string[];
  readTimeMinutes: number;
  isRead?: boolean;
  isSaved?: boolean;
  isOfflineCached?: boolean;
  offlineCachedAt?: string;
}

export type ActiveSection = 'latest' | 'saved' | 'offline' | 'feeds';
export type ReaderFontSize = 'sm' | 'md' | 'lg';
export type ThemeMode = 'light' | 'dark';
