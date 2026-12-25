// Simple line icons (own design, 24x24, stroke = currentColor)
import type { ReactNode } from "react";

function I({ children, size = 22 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const Icon = {
  clock: () => (
    <I>
      <circle cx="12" cy="13" r="7.5" />
      <path d="M12 9v4l2.6 1.8M10 2.8h4" />
    </I>
  ),
  bulb: () => (
    <I>
      <path d="M9 17.5c0-2.2-3-3.6-3-7.2a6 6 0 0 1 12 0c0 3.6-3 5-3 7.2zM9.8 20.5h4.4" />
    </I>
  ),
  hourglass: () => (
    <I>
      <path d="M7 3.5h10M7 20.5h10M8 3.5v3.2c0 2.4 4 3.6 4 5.3s-4 2.9-4 5.3v3.2M16 3.5v3.2c0 2.4-4 3.6-4 5.3s4 2.9 4 5.3v3.2" />
    </I>
  ),
  cup: () => (
    <I>
      <path d="M5 9.5h11.5v5.5a4.5 4.5 0 0 1-4.5 4.5H9.5A4.5 4.5 0 0 1 5 15zM16.5 11h1a2.4 2.4 0 0 1 0 4.8h-1M8.5 3.5c-.8 1 .8 1.8 0 3M12.5 3.5c-.8 1 .8 1.8 0 3" />
    </I>
  ),
  minus: () => (
    <I>
      <path d="M5 12h14" />
    </I>
  ),
  star: () => (
    <I>
      <path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z" />
    </I>
  ),
  rain: () => (
    <I>
      <path d="M7 14.5a4 4 0 0 1-.4-8 5.5 5.5 0 0 1 10.6 1.3 3.4 3.4 0 0 1-.4 6.7M8.5 17.5l-1 2.5M12.5 14.5l-1 2.5M16.5 17.5l-1 2.5" />
    </I>
  ),
  wave: () => (
    <I>
      <path d="M3 8.5c2 0 2.5-2 4.5-2s2.5 2 4.5 2 2.5-2 4.5-2 2.5 2 4.5 2M3 13c2 0 2.5-2 4.5-2s2.5 2 4.5 2 2.5-2 4.5-2 2.5 2 4.5 2M3 17.5c2 0 2.5-2 4.5-2s2.5 2 4.5 2 2.5-2 4.5-2 2.5 2 4.5 2" />
    </I>
  ),
  wind: () => (
    <I>
      <path d="M3.5 9h10a2.6 2.6 0 1 0-2.4-3.6M3.5 12.5h14.5a2.6 2.6 0 1 1-2.4 3.6M3.5 16h7a2.2 2.2 0 1 1-2 3.1" />
    </I>
  ),
  bell: () => (
    <I>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5a2.2 2.2 0 0 0 4 0" />
    </I>
  ),
  bellOff: () => (
    <I>
      <path d="M8.2 6.4A6 6 0 0 1 18 11v4M6.2 9.5A6 6 0 0 0 6 11v5.5L4.5 18H16M10 20.5a2.2 2.2 0 0 0 4 0M4 4l16 16" />
    </I>
  ),
  flame: () => (
    <I>
      <path d="M12 21a6.5 6.5 0 0 1-6.5-6.5c0-3.4 2.3-4.9 3.5-7.5.4-1 .5-2.3.3-3.8 3 1.3 4.3 3.6 4.7 6 .7-.5 1.2-1.3 1.4-2.2 2 2 3.1 4.7 3.1 7.5A6.5 6.5 0 0 1 12 21z" />
    </I>
  ),
  leaf: () => (
    <I>
      <path d="M5 19c0-9 4.5-14 15-14.5C20 14 15.5 18 9 18c-1.5 0-2.7-.3-3.5-.9M5 21c.5-4.5 3-8 8-10.5" />
    </I>
  ),
  calendar: () => (
    <I>
      <path d="M4.5 6.5h15v13h-15zM4.5 10.5h15M8.5 3.5v4M15.5 3.5v4" />
    </I>
  ),
  cloud: () => (
    <I>
      <path d="M7 18.5a4.2 4.2 0 0 1-.5-8.4 5.8 5.8 0 0 1 11.1 1.1A3.7 3.7 0 0 1 17 18.5z" />
      <path d="m9.4 14 1.9 1.9 3.4-3.6" />
    </I>
  ),
  cloudOff: () => (
    <I>
      <path d="M7 18.5a4.2 4.2 0 0 1-.5-8.4 5.8 5.8 0 0 1 11.1 1.1A3.7 3.7 0 0 1 17 18.5z" />
      <path d="M12 11v2.6M12 15.9v.1" />
    </I>
  ),
  back: () => (
    <I>
      <path d="M15 5l-7 7 7 7" />
    </I>
  ),
  plus: () => (
    <I>
      <path d="M12 5v14M5 12h14" />
    </I>
  ),
  pen: () => (
    <I>
      <path d="M4 20l1.5-5L16 4.5a2.1 2.1 0 013 3L8.5 18 4 20z" />
      <path d="M14 6.5l3 3" />
    </I>
  ),
  highlighter: () => (
    <I>
      <path d="M9 15l-3 3v2h4l3-3" />
      <path d="M9 15l7-9 3 3-9 7-1-1z" />
      <path d="M4 21h16" opacity={0.4} />
    </I>
  ),
  eraser: () => (
    <I>
      <path d="M8 20h12" />
      <path d="M4.5 14.5l9-9a2 2 0 012.8 0l3.2 3.2a2 2 0 010 2.8L12 19H8.5l-4-4a.4.4 0 010-.5z" />
      <path d="M9 10l5 5" />
    </I>
  ),
  lasso: () => (
    <I>
      <ellipse cx="12" cy="9" rx="8" ry="5" strokeDasharray="3 2.5" />
      <path d="M8 13c-1 2 0 4 2 4s2 2 1 4" />
    </I>
  ),
  undo: () => (
    <I>
      <path d="M9 7L4 12l5 5" />
      <path d="M4 12h11a5 5 0 010 10h-2" />
    </I>
  ),
  redo: () => (
    <I>
      <path d="M15 7l5 5-5 5" />
      <path d="M20 12H9a5 5 0 000 10h2" />
    </I>
  ),
  pages: () => (
    <I>
      <rect x="4" y="4" width="7" height="9" rx="1.5" />
      <rect x="13" y="4" width="7" height="9" rx="1.5" />
      <rect x="4" y="15" width="7" height="5" rx="1.5" />
      <rect x="13" y="15" width="7" height="5" rx="1.5" />
    </I>
  ),
  tutor: () => (
    <I>
      <path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z" />
      <path d="M18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z" />
    </I>
  ),
  share: () => (
    <I>
      <path d="M12 15V3M7.5 7.5L12 3l4.5 4.5" />
      <path d="M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />
    </I>
  ),
  more: () => (
    <I>
      <circle cx="5" cy="12" r="1.2" fill="currentColor" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <circle cx="19" cy="12" r="1.2" fill="currentColor" />
    </I>
  ),
  settings: () => (
    <I>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" />
    </I>
  ),
  trash: () => (
    <I>
      <path d="M4 7h16M10 11v6M14 11v6" />
      <path d="M6 7l1 13h10l1-13M9 7V4h6v3" />
    </I>
  ),
  copy: () => (
    <I>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" />
    </I>
  ),
  check: () => (
    <I>
      <path d="M5 12.5l4.5 4.5L19 7" />
    </I>
  ),
  close: () => (
    <I>
      <path d="M6 6l12 12M18 6L6 18" />
    </I>
  ),
  send: () => (
    <I>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </I>
  ),
  file: () => (
    <I>
      <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" />
      <path d="M14 3v5h5" />
    </I>
  ),
  finger: () => (
    <I>
      <path d="M9 11V5a1.5 1.5 0 013 0v5" />
      <path d="M12 10V9a1.5 1.5 0 013 0v2M15 11a1.5 1.5 0 013 0v3a7 7 0 01-7 7h-.5a6 6 0 01-4.8-2.4L3.5 15a1.5 1.5 0 012.3-1.9L9 16" />
    </I>
  ),
  search: () => (
    <I>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4-4" />
    </I>
  ),
  text: () => (
    <I>
      <path d="M5 6V4.5h14V6M12 4.5V19.5M9 19.5h6" />
    </I>
  ),
  image: () => (
    <I>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M20.5 16l-5-5-8.5 8" />
    </I>
  ),
  folder: () => (
    <I>
      <path d="M3.5 7.5a2 2 0 012-2h4l2 2.2h7a2 2 0 012 2V17a2 2 0 01-2 2h-13a2 2 0 01-2-2z" />
    </I>
  ),
  warn: () => (
    <I>
      <path d="M12 4l9 15.5H3z" />
      <path d="M12 10v4M12 16.8v.2" />
    </I>
  ),
  eye: () => (
    <I>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </I>
  ),
  laser: () => (
    <I>
      <circle cx="12" cy="12" r="3" fill="currentColor" />
      <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
    </I>
  ),
  fade: () => (
    <I>
      <path d="M4 20l1.5-5L16 4.5a2.1 2.1 0 013 3L8.5 18 4 20z" />
      <path d="M14 20h1M17.5 20h1M21 20h.5" />
    </I>
  ),
  board: () => (
    <I>
      <rect x="3" y="4" width="18" height="12" rx="1.5" />
      <path d="M12 16v4M8 20h8" />
      <path d="M7 12l3-3 2 2 4-4" />
    </I>
  ),
  chevronLeft: () => (
    <I>
      <path d="M14.5 6l-6 6 6 6" />
    </I>
  ),
  chevronRight: () => (
    <I>
      <path d="M9.5 6l6 6-6 6" />
    </I>
  ),
  bookmark: () => (
    <I>
      <path d="M7 4h10a1 1 0 011 1v15l-6-4-6 4V5a1 1 0 011-1z" />
    </I>
  ),
  list: () => (
    <I>
      <path d="M4 6h16M8 12h12M8 18h12" />
    </I>
  ),
  sort: () => (
    <I>
      <path d="M7 5v14M4 16l3 3 3-3M13 6h8M13 12h6M13 18h4" />
    </I>
  ),
  book: () => (
    <I>
      <path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5V19.5" />
    </I>
  ),
  shapes: () => (
    <I>
      <circle cx="8" cy="8" r="4.5" />
      <rect x="11.5" y="11.5" width="8.5" height="8.5" rx="1.5" />
    </I>
  ),
  mic: () => (
    <I>
      <rect x="9" y="3.5" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </I>
  ),
  micOff: () => (
    <I>
      <path d="M9 9V6.5a3 3 0 0 1 6 0v5M14 14.3a3 3 0 0 1-5-2.3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 10.5 5M18.5 11.5a6.5 6.5 0 0 1-.6 2.7M12 18v3M4 4l16 16" />
    </I>
  ),
  cards: () => (
    <I>
      <rect x="3.5" y="8" width="13" height="11" rx="2" />
      <path d="M7.5 5h11a2 2 0 0 1 2 2v8.5" />
    </I>
  ),
  play: () => (
    <I>
      <path d="M8 5.5v13l10.5-6.5z" />
    </I>
  ),
  pause: () => (
    <I>
      <path d="M8.5 6v12M15.5 6v12" />
    </I>
  ),
  alignLeft: () => (
    <I>
      <path d="M4 6h16M4 10h10M4 14h16M4 18h10" />
    </I>
  ),
  alignCenter: () => (
    <I>
      <path d="M4 6h16M7 10h10M4 14h16M7 18h10" />
    </I>
  ),
  alignRight: () => (
    <I>
      <path d="M4 6h16M10 10h10M4 14h16M10 18h10" />
    </I>
  ),
  fill: () => (
    <I>
      <path d="M12 3.5c3.4 4 6 7 6 10.2a6 6 0 01-12 0C6 10.5 8.600 7.5 12 3.5z" />
      <path d="M6.300 14.5h11.400a5.800 5.800 0 01-11.400 0z" fill="currentColor" stroke="none" />
    </I>
  ),
  speaker: () => (
    <I>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.200 4.200 0 010 6M18 6.5a7.800 7.800 0 010 11" />
    </I>
  ),
  magnify: () => (
    <I>
      <rect x="4" y="4" width="16" height="7" rx="1.5" strokeDasharray="2.5 2.200" />
      <rect x="3" y="14" width="18" height="7" rx="1.5" />
      <path d="M7 18.5c1.5-2.5 2.5-2.5 3 0 1-2.5 2-2.5 3 0 1.200-2 2.5-2 4 0" />
    </I>
  ),
  enter: () => (
    <I>
      <path d="M19 6v5a3 3 0 01-3 3H5.5M9.5 10l-4 4 4 4" />
    </I>
  ),
  scan: () => (
    <I>
      <path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16" />
      <path d="M8.5 9h7M8.5 12h7M8.5 15h4" />
    </I>
  ),
  turn: () => (
    <I>
      <path d="M19.5 12a7.5 7.5 0 11-2.4-5.5" />
      <path d="M19.8 3.6v4h-4" />
    </I>
  ),
  crop: () => (
    <I>
      <path d="M7 3v12.5A1.5 1.5 0 008.5 17H21M3 7h12.5A1.5 1.5 0 0117 8.5V21" />
    </I>
  ),
  camera: () => (
    <I>
      <path d="M4 8h3.5L9 5.5h6L16.5 8H20a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" />
      <circle cx="12" cy="13" r="3.3" />
    </I>
  ),
  tape: () => (
    <I>
      <rect x="3" y="8.5" width="18" height="7" rx="1.5" />
      <path d="M7 15.5l4-7M12 15.5l4-7" />
    </I>
  ),
  paste: () => (
    <I>
      <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" />
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <path d="M12 11v6M9.5 14.5L12 17l2.5-2.5" />
    </I>
  ),
  lock: () => (
    <I>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </I>
  ),
  people: () => (
    <I>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3 19c.5-3.4 2.8-5.2 6-5.2s5.5 1.8 6 5.2" />
      <path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.8 14.3c1.8.7 2.9 2.3 3.2 4.7" />
    </I>
  ),
  plane: () => (
    <I>
      <path d="M20.5 3.5L10 14M20.5 3.5l-6.5 17-4-6.5-6.5-4z" />
    </I>
  ),
  inbox: () => (
    <I>
      <path d="M12 3.5v9M8.5 9l3.5 3.5L15.5 9" />
      <path d="M4 13.5v4.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4.5h-4.5l-1.5 2.5h-4l-1.5-2.5z" />
    </I>
  ),
  link: () => (
    <I>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" />
    </I>
  ),
  swap: () => (
    <I>
      <path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4" />
    </I>
  ),
  split: () => (
    <I>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M12 5v14" />
    </I>
  ),
  calc: () => (
    <I>
      <rect x="5" y="3" width="14" height="18" rx="2.5" />
      <path d="M8.5 7.5h7M8.7 12h.01M12 12h.01M15.3 12h.01M8.7 16.5h.01M12 16.5h.01M15.3 16.5h.01" />
    </I>
  ),
  table: () => (
    <I>
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
      <path d="M4 10h16M4 14.5h16M12 5v14" />
    </I>
  ),
  room: () => (
    <I>
      <path d="M4 3.5h16M4 20.5h16M12 7.5v9M9 10l3-3 3 3M9 14l3 3 3-3" />
    </I>
  ),
  tidy: () => (
    <I>
      <path d="M3 19.5h18M4 15c1.5-6 3.5-6 4 0 1.2-6 3-6 3.8 0 1.5-5 3-5 4.2 0" />
      <path d="M18.5 3.5v5M16 6h5" />
    </I>
  ),
  front: () => (
    <I>
      <rect x="4" y="4" width="11" height="11" rx="2" fill="currentColor" />
      <path d="M18 9h.5A1.5 1.5 0 0 1 20 10.5v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5V18" />
    </I>
  ),
  behind: () => (
    <I>
      <rect x="4" y="4" width="11" height="11" rx="2" />
      <path d="M18 9h.5A1.5 1.5 0 0 1 20 10.5v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5V18h7a2 2 0 0 0 2-2z" fill="currentColor" />
    </I>
  ),
  setSquare: () => (
    <I>
      <path d="M3 18h18L12 6z" />
      <path d="M9 18a3 3 0 0 1 6 0" />
    </I>
  ),
  ruler: () => (
    <I>
      <rect x="2.5" y="8" width="19" height="8" rx="1.5" />
      <path d="M6.5 8v3M10 8v4M14 8v3M17.5 8v4" />
    </I>
  ),
  compass: () => (
    <I>
      <circle cx="12" cy="5" r="2" />
      <path d="M11 7 6.5 20M13 7l4.5 13M8 15.5c2.6 1.4 5.4 1.4 8 0" />
    </I>
  ),
  formula: () => (
    <I>
      <path d="M17 6V4H6l6 8-6 8h11v-2" />
    </I>
  ),
  backspace: () => (
    <I>
      <path d="M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7z" />
      <path d="m11.5 9.5 5 5m0-5-5 5" />
    </I>
  ),
  tab: () => (
    <I>
      <path d="M4 12h12" />
      <path d="m12 7 5 5-5 5" />
      <path d="M20 6v12" />
    </I>
  ),
  graph: () => (
    <I>
      <path d="M5 4v15h15" />
      <path d="M7 8c2.5 9 5 9 7 3 1-3 2.5-4.5 5-5" />
    </I>
  ),
  zoomFit: () => (
    <I>
      <path d="M4 9V5a1 1 0 011-1h4M15 4h4a1 1 0 011 1v4M20 15v4a1 1 0 01-1 1h-4M9 20H5a1 1 0 01-1-1v-4" />
    </I>
  ),
};
