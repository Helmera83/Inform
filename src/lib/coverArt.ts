import type {CoverArtworkSpec, CoverMotif} from '../types';

const ARCHIVAL_PALETTES: Array<{
  background: string;
  primary: string;
  secondary: string;
  accent: string;
}> = [
  // Warm limestone & vermilion
  {background: '#EFEAE1', primary: '#2B2825', secondary: '#C9C0B1', accent: '#A63A26'},
  // Deep slate & ochre
  {background: '#22262A', primary: '#E7E2D8', secondary: '#404850', accent: '#C68B59'},
  // Archival sage & charcoal
  {background: '#DFE5DE', primary: '#26302A', secondary: '#AAB8AC', accent: '#8F4F3E'},
  // Indigo blueprint & parchment
  {background: '#1E2A3A', primary: '#F1ECE2', secondary: '#3B4F69', accent: '#D0945E'},
  // Soft clay & ink
  {background: '#E8DDD4', primary: '#241F1D', secondary: '#C4B1A1', accent: '#36544F'},
  // Graphite & sand
  {background: '#2A2927', primary: '#ECE7DF', secondary: '#4F4C46', accent: '#D47255'},
  // Mist blue & espresso
  {background: '#E2E6EA', primary: '#1F2328', secondary: '#B6C0CA', accent: '#9B4D32'},
  // Forest dusk & alabaster
  {background: '#1D2926', primary: '#EFECE4', secondary: '#384D47', accent: '#C9985A'},
];

const MOTIFS: CoverMotif[] = ['horizon', 'arch', 'orbit', 'monolith', 'grid', 'waves'];

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash >>> 0);
}

export function buildFallbackCoverSpec(
  title: string,
  category = 'Editorial',
  seedOffset = 0
): CoverArtworkSpec {
  const hash = hashString(`${category}:${title}:${seedOffset}`);
  const palette = ARCHIVAL_PALETTES[hash % ARCHIVAL_PALETTES.length];
  const motif = MOTIFS[(hash >> 4) % MOTIFS.length];
  const focalX = 32 + ((hash >> 8) % 36);
  const focalY = 34 + ((hash >> 12) % 32);
  const rotation = (((hash >> 16) % 24) - 12);

  return {
    ...palette,
    motif,
    focalX,
    focalY,
    rotation,
    caption: `${category} Plate · No. ${String((hash % 89) + 10)}`,
    isAiDirected: false,
  };
}

export function formatRelativeDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Recent';

  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

export function formatFullDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Recent Edition';
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}
