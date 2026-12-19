import React from 'react';
import { Snowflake } from 'lucide-react';

// A fixed pattern keeps the lights and snow in place when the board polls the server.
const bulbs = ['#ffbd56', '#ff6258', '#55e6be', '#ffd885'];
const flakes = Array.from({ length: 46 }, (_, i) => ({
  left: `${(i * 43) % 101}%`,
  width: 2 + (i % 4),
  animationDelay: `-${(i * 17) % 29}s`,
  animationDuration: `${15 + (i * 7) % 15}s`,
}));

export function ChristmasDecor() {
  return (
    <div aria-hidden="true" className="christmas-sky">
      {flakes.map((style, i) => <i key={i} style={style} />)}
    </div>
  );
}

export function Garland() {
  return (
    <svg className="christmas-garland" width="100%" height="28" aria-hidden="true">
      <defs>
        <pattern id="festoon" width="320" height="28" patternUnits="userSpaceOnUse">
          <path d="M0 0 Q160 23 320 0" stroke="#467066" strokeWidth="1.5" fill="none" />
          {Array.from({ length: 8 }, (_, i) => {
            const t = (i + 0.5) / 8;
            return (
              <g key={i} transform={`translate(${320 * t} ${46 * t * (1 - t)}) rotate(${i % 2 ? 14 : -14})`}>
                <path d="M0 0v4" stroke="#a5854b" strokeWidth="3" />
                <ellipse cx="0" cy="6" rx="2.6" ry="4" fill={bulbs[i % 4]} />
              </g>
            );
          })}
        </pattern>
      </defs>
      <rect width="100%" height="28" fill="url(#festoon)" />
    </svg>
  );
}

export function ChristmasBanner({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div className="christmas-banner">
      <div className="christmas-caption">
        <div className="flex items-center gap-2 font-bold text-[11px] uppercase tracking-[0.19em] text-amber-200">
          <Snowflake size={16} /> {label}
        </div>
        <h1>Новогодняя ночь</h1>
        {children}
      </div>
    </div>
  );
}
