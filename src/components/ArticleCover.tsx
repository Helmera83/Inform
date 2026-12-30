import {useEffect, useId, useState} from 'react';
import type {CoverArtworkSpec} from '../types';
import {buildFallbackCoverSpec} from '../lib/coverArt';

interface ArticleCoverProps {
  title: string;
  category: string;
  imageUrl?: string;
  coverSpec?: CoverArtworkSpec;
  className?: string;
  aspectClassName?: string;
  showPlateCaption?: boolean;
  priority?: boolean;
}

export function ArticleCover({
  title,
  category,
  imageUrl,
  coverSpec,
  className = '',
  aspectClassName = 'aspect-[4/3]',
  showPlateCaption = false,
  priority = false,
}: ArticleCoverProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const patternId = useId().replace(/:/g, '');

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const showPhoto = Boolean(imageUrl) && !imgFailed;

  if (showPhoto && imageUrl) {
    return (
      <div
        className={`relative overflow-hidden rounded-xl bg-zinc-100 dark:bg-zinc-900 ${aspectClassName} ${className}`}
      >
        <img
          src={imageUrl}
          alt={title}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  const spec = coverSpec ?? buildFallbackCoverSpec(title, category);
  const cx = Math.round((spec.focalX / 100) * 800);
  const cy = Math.round((spec.focalY / 100) * 560);

  return (
    <div
      className={`relative overflow-hidden rounded-xl ${aspectClassName} ${className}`}
      style={{backgroundColor: spec.background}}
      role="img"
      aria-label={`Editorial illustration for ${title}`}
    >
      <svg
        viewBox="0 0 800 560"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.02]"
      >
        <defs>
          <filter id={`grain-${patternId}`}>
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.78"
              numOctaves="2"
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncA type="linear" slope="0.06" />
            </feComponentTransfer>
          </filter>
        </defs>

        <rect width="800" height="560" fill={spec.background} />

        {/* Subtle editorial margin rules */}
        <rect
          x="32"
          y="32"
          width="736"
          height="496"
          fill="none"
          stroke={spec.primary}
          strokeOpacity="0.14"
          strokeWidth="1"
        />

        <g transform={`rotate(${spec.rotation} 400 280)`}>
          {spec.motif === 'horizon' && (
            <>
              <rect x="-80" y={cy} width="960" height="380" fill={spec.secondary} opacity="0.58" />
              <circle cx={cx} cy={cy} r="118" fill={spec.accent} opacity="0.92" />
              <rect x="-80" y={cy + 36} width="960" height="340" fill={spec.primary} opacity="0.88" />
              <line x1="90" y1={cy} x2="710" y2={cy} stroke={spec.background} strokeWidth="2" opacity="0.7" />
              <line x1="160" y1={cy + 92} x2="640" y2={cy + 92} stroke={spec.secondary} strokeWidth="1.5" opacity="0.5" />
            </>
          )}

          {spec.motif === 'arch' && (
            <>
              <path
                d={`M ${cx - 190} 560 L ${cx - 190} 260 A 190 190 0 0 1 ${cx + 190} 260 L ${cx + 190} 560 Z`}
                fill={spec.secondary}
                opacity="0.75"
              />
              <path
                d={`M ${cx - 110} 560 L ${cx - 110} 290 A 110 110 0 0 1 ${cx + 110} 290 L ${cx + 110} 560 Z`}
                fill={spec.primary}
              />
              <circle cx={cx} cy="215" r="46" fill={spec.accent} />
              <line x1="120" y1="450" x2="680" y2="450" stroke={spec.background} strokeWidth="2" opacity="0.45" />
            </>
          )}

          {spec.motif === 'orbit' && (
            <>
              <circle cx={cx} cy={cy} r="185" fill="none" stroke={spec.secondary} strokeWidth="1.5" />
              <circle cx={cx} cy={cy} r="130" fill="none" stroke={spec.primary} strokeWidth="1.2" strokeDasharray="6 8" opacity="0.6" />
              <circle cx={cx} cy={cy} r="74" fill={spec.primary} />
              <circle cx={cx + 116} cy={cy - 84} r="32" fill={spec.accent} />
              <circle cx={cx - 130} cy={cy + 68} r="18" fill={spec.secondary} />
              <line x1={cx - 240} y1={cy} x2={cx + 240} y2={cy} stroke={spec.primary} strokeOpacity="0.22" strokeWidth="1" />
            </>
          )}

          {spec.motif === 'monolith' && (
            <>
              <rect x={cx - 165} y="110" width="140" height="360" fill={spec.secondary} opacity="0.82" />
              <rect x={cx - 55} y="155" width="185" height="330" fill={spec.primary} />
              <rect x={cx + 72} y="92" width="76" height="190" fill={spec.accent} opacity="0.94" />
              <line x1="90" y1="430" x2="710" y2="430" stroke={spec.primary} strokeOpacity="0.3" strokeWidth="1.5" />
            </>
          )}

          {spec.motif === 'grid' && (
            <>
              {[0, 1, 2, 3].map((row) =>
                [0, 1, 2, 3, 4].map((col) => {
                  const x = 135 + col * 108;
                  const y = 96 + row * 94;
                  const idx = row * 5 + col;
                  const isAccent = idx === ((Math.round(spec.focalX) + Math.round(spec.focalY)) % 14) + 2;
                  const isSolid = (row + col) % 3 === 0;
                  return (
                    <rect
                      key={`${row}-${col}`}
                      x={x}
                      y={y}
                      width="88"
                      height="76"
                      fill={isAccent ? spec.accent : isSolid ? spec.primary : spec.secondary}
                      opacity={isAccent ? 0.96 : isSolid ? 0.85 : 0.42}
                    />
                  );
                })
              )}
            </>
          )}

          {spec.motif === 'waves' && (
            <>
              <path
                d={`M -60 ${cy - 40} Q 180 ${cy - 140} 400 ${cy - 30} T 860 ${cy - 40} L 860 620 L -60 620 Z`}
                fill={spec.secondary}
                opacity="0.7"
              />
              <path
                d={`M -60 ${cy + 35} Q 210 ${cy - 55} 430 ${cy + 45} T 860 ${cy + 20} L 860 620 L -60 620 Z`}
                fill={spec.primary}
                opacity="0.9"
              />
              <circle cx={cx} cy={cy - 98} r="44" fill={spec.accent} />
            </>
          )}
        </g>

        {/* Subtle print-paper grain overlay */}
        <rect width="800" height="560" filter={`url(#grain-${patternId})`} opacity="0.9" />
      </svg>

      {showPlateCaption && (
        <div
          className="absolute bottom-4 left-5 right-5 flex items-center justify-between text-[11px] font-mono tracking-wide"
          style={{color: spec.primary, opacity: 0.78}}
        >
          <span className="truncate">{spec.caption}</span>
          <span className="whitespace-nowrap shrink-0 ml-3">
            {spec.isAiDirected ? 'AI Plate' : 'Archival Plate'}
          </span>
        </div>
      )}
    </div>
  );
}
