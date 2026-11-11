import React from 'react';

// Shared vector geometry keeps the application mark and export assets consistent.
export default function Brand({ size = 28, monochrome = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" aria-hidden="true" className="il-logo">
      <path
        fill={monochrome ? 'currentColor' : 'var(--brand-leaf, #6ac52a)'}
        d="M16 45C5 21 25 8 51 7C52 30 42 46 23 46L37 22C27 30 21 38 16 45Z"
      />
      <rect
        x="14"
        y="55"
        width="22"
        height="62"
        rx="11"
        fill={monochrome ? 'currentColor' : 'var(--brand-ink, #00562d)'}
      />
      <path
        d="M52 106V74C52 55 65 42 83 42S114 55 114 74V106"
        fill="none"
        stroke={monochrome ? 'currentColor' : 'var(--brand-ink, #00562d)'}
        strokeWidth="22"
        strokeLinecap="round"
      />
    </svg>
  );
}
