import React from 'react';

// Фоновый декор хэллоуинской темы: лежит под контентом (z-0), не перехватывает клики.

const BAT_PATH =
  'M32 9l-2.2 3.4C28.6 9.6 22.8 7 15 8.2c3 1.8 4.4 4.6 3.6 7.6-4.2-2.2-9.6-2.4-14.2.6 6.2.2 10.4 3.2 12.6 7.4 2.4-2.8 6.4-3.8 9.6-2.8C27.8 23 29.8 24 32 24s4.2-1 5.4-3c3.2-1 7.2 0 9.6 2.8 2.2-4.2 6.4-7.2 12.6-7.4-4.6-3-10-2.8-14.2-.6-.8-3 .6-5.8 3.6-7.6C41.2 7 35.4 9.6 34.2 12.4L32 9z';

const BATS = [
  { top: '14%', size: 46, duration: 26, delay: 0 },
  { top: '30%', size: 30, duration: 34, delay: -12 },
  { top: '8%', size: 22, duration: 41, delay: -25 },
];

type BatProps = (typeof BATS)[number] & { key?: React.Key };

function Bat({ top, size, duration, delay }: BatProps) {
  return (
    <div
      className="hw-bat"
      style={{ top, width: size, animationDuration: `${duration}s`, animationDelay: `${delay}s` }}
    >
      <svg viewBox="0 0 64 32" className="hw-bat-wings" style={{ animationDelay: `${delay}s` }}>
        <path d={BAT_PATH} fill="currentColor" />
      </svg>
    </div>
  );
}

function Cobweb({ className }: { className: string }) {
  const R = 190;
  const angles = [0, 15, 30, 45, 60, 75, 90].map((a) => (a * Math.PI) / 180);
  const point = (r: number, a: number) => [r * Math.cos(a), r * Math.sin(a)];
  const rings = [36, 72, 112, 154].map((r) => {
    let d = '';
    angles.forEach((a, i) => {
      const [x, y] = point(r, a);
      if (i === 0) {
        d += `M${x.toFixed(1)} ${y.toFixed(1)}`;
        return;
      }
      // Нити провисают к центру паутины
      const mid = (angles[i - 1] + a) / 2;
      const [cx, cy] = point(r * 0.86, mid);
      d += ` Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
    });
    return d;
  });

  return (
    <svg viewBox="0 0 200 200" className={className}>
      <g fill="none" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round">
        {angles.map((a, i) => {
          const [x, y] = point(R, a);
          return <line key={i} x1="0" y1="0" x2={x} y2={y} />;
        })}
        {rings.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
      {/* Паучок на нити */}
      <g className="hw-spider">
        <line x1="104" y1="40" x2="104" y2="118" stroke="currentColor" strokeWidth="0.8" />
        <ellipse cx="104" cy="124" rx="5" ry="6.5" fill="currentColor" />
        <circle cx="104" cy="116" r="3.4" fill="currentColor" />
        <path
          d="M99 121l-7-4M99 124l-8 0M99 127l-7 4M109 121l7-4M109 124l8 0M109 127l7 4"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

function Pumpkin({ className, size }: { className: string; size: number }) {
  return (
    <svg viewBox="0 0 120 100" className={className} style={{ width: size }}>
      <path d="M58 18c0-8 3-13 9-16l3 4c-4 2-6 6-6 12z" fill="#4d7c0f" />
      <ellipse cx="34" cy="58" rx="26" ry="36" fill="#c2410c" />
      <ellipse cx="86" cy="58" rx="26" ry="36" fill="#c2410c" />
      <ellipse cx="60" cy="58" rx="28" ry="40" fill="#ea580c" />
      <ellipse cx="60" cy="58" rx="12" ry="39" fill="#f97316" opacity="0.55" />
      {/* Светящееся лицо */}
      <g className="hw-pumpkin-glow" fill="#fde047">
        <path d="M38 46l10-10 8 12z" />
        <path d="M82 46l-10-10-8 12z" />
        <path d="M36 66c8 10 40 10 48 0l-6 2-4 6-6-5-8 6-8-6-6 5-4-6z" />
      </g>
    </svg>
  );
}

export function HalloweenDecor() {
  return (
    <div className="hw-decor" aria-hidden="true">
      <div className="hw-sky" />
      <div className="hw-moon" />
      {BATS.map((bat, i) => (
        <Bat key={i} {...bat} />
      ))}
      <Cobweb className="hw-web hw-web-left" />
      <Cobweb className="hw-web hw-web-right" />
      <div className="hw-fog" />
      <Pumpkin className="hw-pumpkin hw-pumpkin-left" size={88} />
      <Pumpkin className="hw-pumpkin hw-pumpkin-right" size={64} />
    </div>
  );
}
