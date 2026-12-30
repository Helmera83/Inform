import type {FeedSource} from '../types';

export const PLACEHOLDER_FEED_ID = 'feed-folio-edition';

export const DEFAULT_FEEDS: FeedSource[] = [
  {
    id: 'feed-smashing',
    name: 'Smashing Magazine',
    url: 'https://www.smashingmagazine.com/feed/',
    siteUrl: 'https://www.smashingmagazine.com',
    category: 'Design',
    description: 'Practical essays on web typography, interface craft, and frontend engineering.',
  },
  {
    id: 'feed-ars',
    name: 'Ars Technica',
    url: 'https://feeds.arstechnica.com/arstechnica/index',
    siteUrl: 'https://arstechnica.com',
    category: 'Technology',
    description: 'In-depth reporting on computing, science, optics, and engineering.',
  },
  {
    id: 'feed-colossal',
    name: 'Colossal',
    url: 'https://www.thisiscolossal.com/feed/',
    siteUrl: 'https://www.thisiscolossal.com',
    category: 'Culture',
    description: 'Visual art, contemporary craft, photography, and architectural installations.',
  },
  {
    id: 'feed-aeon',
    name: 'Aeon Essays',
    url: 'https://aeon.co/feed.rss',
    siteUrl: 'https://aeon.co',
    category: 'Science',
    description: 'Long-form essays across philosophy, science, history, and culture.',
  },
];

