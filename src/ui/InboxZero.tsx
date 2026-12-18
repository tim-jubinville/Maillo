import { useEffect, useMemo, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { setState } from '../store';

const COLORS = ['var(--accent)', '#FFD24D', '#FF8A70', '#4FD1C2', '#9C85FF', '#6FD898', '#FFA45E', '#D08AEB'];

/**
 * What an empty list shows: the Inbox emptied (a tray under a rising sun), nothing unread (an opened envelope),
 * nothing starred (an empty star), no search results (a magnifier) or any other empty folder (an empty tray).
 */
export type EmptyArt = 'inbox' | 'unread' | 'starred' | 'search' | 'folder';

/**
 * An empty list. `celebrate` drops confetti, only when the user's own action just emptied the list. `action` is a
 * button under the text (Show all, when a filter hides everything).
 */
export function InboxZero({ title, sub, celebrate, art = 'inbox', action }: { title: string; sub: string; celebrate?: boolean; art?: EmptyArt; action?: { label: string; run: () => void } }) {
  // Play once: keep it for this showing, and clear the flag so a reload or revisit stays calm.
  const [play] = useState(!!celebrate);
  useEffect(() => {
    if (play) setState({ celebrate: undefined });
  }, []);
  const pieces = useMemo(
    () =>
      Array.from({ length: 34 }, (_, i) => {
        const left = 4 + Math.random() * 92;
        const delay = Math.random() * 0.6;
        const dur = 1.9 + Math.random() * 1.4;
        const drift = (Math.random() - 0.5) * 120;
        const spin = (Math.random() > 0.5 ? 1 : -1) * (360 + Math.random() * 540);
        const w = 6 + Math.random() * 6;
        const round = i % 4 === 0;
        return {
          style: {
            left: `${left}%`,
            width: `${w}px`,
            height: `${round ? w : w * 0.45}px`,
            borderRadius: round ? '50%' : '2px',
            background: COLORS[i % COLORS.length],
            animationDelay: `${delay}s`,
            animationDuration: `${dur}s`,
            '--drift': `${drift}px`,
            '--spin': `${spin}deg`
          } as Record<string, string>
        };
      }),
    []
  );
  return (
    <div class={`zero zero-${art}`} role="status">
      {play && (
        <div class="confetti" aria-hidden="true">
          {pieces.map((p) => (
            <i style={p.style} />
          ))}
        </div>
      )}
      <svg class="zero-art" viewBox="0 0 240 180" width="240" height="180" aria-hidden="true">
        <defs>
          <linearGradient id="zz-tray" x1="0" y1="0" x2="0.3" y2="1">
            <stop offset="0" style={{ stopColor: 'color-mix(in srgb, var(--accent) 55%, #ffffff)' }} />
            <stop offset="1" style={{ stopColor: 'var(--accent)' }} />
          </linearGradient>
          <linearGradient id="zz-back" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: 'color-mix(in srgb, var(--accent) 22%, #ffffff)' }} />
            <stop offset="1" style={{ stopColor: 'color-mix(in srgb, var(--accent) 40%, #ffffff)' }} />
          </linearGradient>
          <linearGradient id="zz-sun" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#FFE68A" />
            <stop offset="1" stop-color="#F5A623" />
          </linearGradient>
          <linearGradient id="zz-sheen" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffffff" stop-opacity=".45" />
            <stop offset=".6" stop-color="#ffffff" stop-opacity="0" />
          </linearGradient>
        </defs>
        <ellipse cx="120" cy="164" rx="78" ry="8" fill="currentColor" opacity=".08" />
        {ART[art]}
      </svg>
      <b class="zero-title">{title}</b>
      <span class="zero-sub">{sub}</span>
      {action && <button type="button" class="btn sm zero-act" onClick={action.run}>{action.label}</button>}
    </div>
  );
}

// The tray, its back and its front, shared by the Inbox and empty folder pictures.
const TRAY = (
  <>
    <path d="M44 104 60 76a8 8 0 0 1 7-4h106a8 8 0 0 1 7 4l16 28v42a10 10 0 0 1-10 10H54a10 10 0 0 1-10-10z" fill="url(#zz-back)" />
    <path d="M44 104h44l10 16h44l10-16h44v42a10 10 0 0 1-10 10H54a10 10 0 0 1-10-10z" fill="url(#zz-tray)" />
    <path d="M44 104h44l10 16h44l10-16h44v42a10 10 0 0 1-10 10H54a10 10 0 0 1-10-10z" fill="url(#zz-sheen)" />
  </>
);

const SPARKS = (
  <>
    <g fill="#FFD24D">
      <path d="M40 40l2.4 6 6 2.4-6 2.4-2.4 6-2.4-6-6-2.4 6-2.4z" />
      <path d="M200 30l1.8 4.4 4.4 1.8-4.4 1.8-1.8 4.4-1.8-4.4-4.4-1.8 4.4-1.8z" />
    </g>
    <circle cx="186" cy="76" r="4" style={{ fill: 'color-mix(in srgb, var(--accent) 60%, #ffffff)' }} />
    <circle cx="56" cy="70" r="3" fill="#FF8A70" />
  </>
);

/** A round yellow badge with a white check, like the Inbox's sun, at (x, y). */
const check = (x: number, y: number, r: number) => (
  <g class="zero-sun" style={{ transformOrigin: `${x}px ${y}px` }}>
    <circle cx={x} cy={y} r={r} fill="url(#zz-sun)" />
    <circle cx={x} cy={y} r={r} fill="url(#zz-sheen)" />
    <path d={`M${x - r * 0.46} ${y}l${r * 0.32} ${r * 0.32}L${x + r * 0.5} ${y - r * 0.36}`} fill="none" stroke="#ffffff" stroke-width={r / 4} stroke-linecap="round" stroke-linejoin="round" />
  </g>
);

const ART: Record<EmptyArt, JSX.Element> = {
  inbox: (
    <>
      {check(120, 44, 28)}
      {TRAY}
      {SPARKS}
    </>
  ),
  // Everything read: an opened envelope, its letter out, and a check.
  unread: (
    <>
      <path d="M56 98 120 58l64 40v50a8 8 0 0 1-8 8H64a8 8 0 0 1-8-8z" fill="url(#zz-back)" />
      <g class="zero-lift">
        <rect x="76" y="50" width="88" height="74" rx="6" fill="#ffffff" />
        <rect x="76" y="50" width="88" height="74" rx="6" fill="none" stroke="currentColor" stroke-opacity=".08" />
        <rect x="88" y="64" width="52" height="6" rx="3" style={{ fill: 'color-mix(in srgb, var(--accent) 45%, #ffffff)' }} />
        <rect x="88" y="78" width="64" height="5" rx="2.5" fill="currentColor" opacity=".1" />
        <rect x="88" y="90" width="58" height="5" rx="2.5" fill="currentColor" opacity=".1" />
      </g>
      <path d="M56 98l64 36 64-36v50a8 8 0 0 1-8 8H64a8 8 0 0 1-8-8z" fill="url(#zz-tray)" />
      <path d="M56 98l64 36 64-36v50a8 8 0 0 1-8 8H64a8 8 0 0 1-8-8z" fill="url(#zz-sheen)" />
      {check(178, 54, 20)}
      <path d="M40 40l2.4 6 6 2.4-6 2.4-2.4 6-2.4-6-6-2.4 6-2.4z" fill="#FFD24D" />
      <circle cx="56" cy="76" r="3" fill="#FF8A70" />
      <circle cx="204" cy="100" r="4" style={{ fill: 'color-mix(in srgb, var(--accent) 60%, #ffffff)' }} />
    </>
  ),
  // Nothing starred yet: an empty star, waiting, with a little sparkle.
  starred: (
    <>
      <g class="zero-sun" style={{ transformOrigin: '120px 82px' }}>
        <path d="M120 28L133.5 63.4L171.4 65.3L141.9 89.1L151.7 125.7L120 105L88.3 125.7L98.1 89.1L68.6 65.3L106.5 63.4z" fill="url(#zz-back)" stroke="url(#zz-tray)" stroke-width="7" stroke-linejoin="round" />
        <path d="M120 28L133.5 63.4L171.4 65.3L141.9 89.1L151.7 125.7L120 105L88.3 125.7L98.1 89.1L68.6 65.3L106.5 63.4z" fill="url(#zz-sheen)" />
      </g>
      <path d="M182 36l2.4 6 6 2.4-6 2.4-2.4 6-2.4-6-6-2.4 6-2.4z" fill="#FFD24D" />
      <path d="M52 112l1.8 4.4 4.4 1.8-4.4 1.8-1.8 4.4-1.8-4.4-4.4-1.8 4.4-1.8z" fill="#FFD24D" />
      <circle cx="58" cy="50" r="3" fill="#FF8A70" />
      <circle cx="190" cy="118" r="4" style={{ fill: 'color-mix(in srgb, var(--accent) 60%, #ffffff)' }} />
    </>
  ),
  // No results: a magnifier over faint lines of text.
  search: (
    <>
      <rect x="58" y="62" width="124" height="84" rx="10" fill="url(#zz-back)" />
      <rect x="72" y="80" width="60" height="6" rx="3" fill="#ffffff" opacity=".8" />
      <rect x="72" y="96" width="92" height="6" rx="3" fill="#ffffff" opacity=".6" />
      <rect x="72" y="112" width="76" height="6" rx="3" fill="#ffffff" opacity=".6" />
      <g class="zero-sun" style={{ transformOrigin: '138px 84px' }}>
        <path d="M159 108l26 26" stroke="url(#zz-tray)" stroke-width="13" stroke-linecap="round" />
        <circle cx="138" cy="84" r="30" fill="#ffffff" fill-opacity=".55" stroke="url(#zz-tray)" stroke-width="9" />
        <circle cx="138" cy="84" r="30" fill="url(#zz-sheen)" />
      </g>
      <path d="M44 44l2.4 6 6 2.4-6 2.4-2.4 6-2.4-6-6-2.4 6-2.4z" fill="#FFD24D" />
      <circle cx="198" cy="56" r="4" style={{ fill: 'color-mix(in srgb, var(--accent) 60%, #ffffff)' }} />
      <circle cx="52" cy="136" r="3" fill="#FF8A70" />
    </>
  ),
  // Any other empty folder: the tray on its own, calm, without the sun.
  folder: (
    <>
      {TRAY}
      <circle cx="120" cy="50" r="4" style={{ fill: 'color-mix(in srgb, var(--accent) 45%, #ffffff)' }} />
      <circle cx="98" cy="38" r="2.5" fill="currentColor" opacity=".15" />
      <circle cx="144" cy="34" r="3" fill="currentColor" opacity=".12" />
    </>
  )
};
