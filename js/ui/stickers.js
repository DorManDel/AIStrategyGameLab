// Chat stickers and emoji for Friends rooms. The stickers are original SVG drawings made for this project
// (no outside artwork); a message carries only the sticker's name, and every browser draws it from here.

const S = (body, bg = '#1e2235') => `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><circle cx="32" cy="32" r="30" fill="${bg}"/>${body}</svg>`;

export const STICKERS = {
  crown: S('<path d="M12 42 16 20l10 10 6-14 6 14 10-10 4 22z" fill="#f5c451" stroke="#7a5a12" stroke-width="2" stroke-linejoin="round"/><rect x="12" y="42" width="40" height="7" rx="2" fill="#e0a92e"/><circle cx="32" cy="35" r="3" fill="#e0475a"/>'),
  castle: S('<path d="M14 50V24h6v5h5v-5h6v5h2v-5h6v5h5v-5h6v26z" fill="#9aa4b8" stroke="#4b5366" stroke-width="2" stroke-linejoin="round"/><path d="M27 50V40a5 5 0 0 1 10 0v10z" fill="#4b3a2a"/><path d="M32 10v14M32 10l9 4-9 4" fill="#e0475a" stroke="#4b5366" stroke-width="2"/>'),
  swords: S('<path d="m16 16 26 26M48 16 22 42" stroke="#cfd6e4" stroke-width="5" stroke-linecap="round"/><path d="m40 44 6 6M24 44l-6 6M38 40l6-2M26 40l-6-2" stroke="#8a6a3a" stroke-width="5" stroke-linecap="round"/>'),
  shield: S('<path d="M32 10 14 17v13c0 11 8 19 18 24 10-5 18-13 18-24V17z" fill="#4f8cff" stroke="#1d3d7a" stroke-width="3" stroke-linejoin="round"/><path d="M32 18v28M22 30h20" stroke="#fff" stroke-width="4" stroke-linecap="round"/>'),
  trophy: S('<path d="M22 14h20v10a10 10 0 0 1-20 0z" fill="#f5c451" stroke="#7a5a12" stroke-width="2"/><path d="M22 18h-6a6 6 0 0 0 6 8M42 18h6a6 6 0 0 1-6 8" fill="none" stroke="#7a5a12" stroke-width="2.5"/><path d="M29 34h6v8h-6z" fill="#e0a92e"/><rect x="22" y="42" width="20" height="7" rx="2" fill="#8a6a3a"/>'),
  fire: S('<path d="M32 10c4 9 14 13 14 26a14 14 0 0 1-28 0c0-7 4-10 6-14 1 5 3 7 5 8-1-8 1-14 3-20z" fill="#ff7a29"/><path d="M32 30c2 4 7 6 7 12a7 7 0 0 1-14 0c0-4 4-7 7-12z" fill="#ffd23f"/>'),
  skull: S('<path d="M32 12c-11 0-18 7-18 17 0 6 3 10 7 12v7h22v-7c4-2 7-6 7-12 0-10-7-17-18-17z" fill="#e9edf5" stroke="#5b6378" stroke-width="2"/><circle cx="25" cy="30" r="5" fill="#1e2235"/><circle cx="39" cy="30" r="5" fill="#1e2235"/><path d="M29 40l3-4 3 4z" fill="#1e2235"/>'),
  gg: S('<text x="32" y="42" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="26" fill="#3fcf6e" stroke="#0e3d22" stroke-width="2">GG</text>'),
  laugh: S('<circle cx="32" cy="32" r="22" fill="#ffc23d"/><path d="M20 27q4-5 8 0M36 27q4-5 8 0" fill="none" stroke="#5a3a00" stroke-width="3" stroke-linecap="round"/><path d="M19 35h26a13 13 0 0 1-26 0z" fill="#5a1a1a"/><path d="M24 44q8 5 16 0" fill="#e0475a"/><path d="M13 30q-3 4 1 8M51 30q3 4-1 8" stroke="#4fc3ff" stroke-width="3" fill="none" stroke-linecap="round"/>'),
  angry: S('<circle cx="32" cy="32" r="22" fill="#ff6b4a"/><path d="M20 24l9 4M44 24l-9 4" stroke="#3a0a00" stroke-width="3" stroke-linecap="round"/><circle cx="25" cy="31" r="3" fill="#3a0a00"/><circle cx="39" cy="31" r="3" fill="#3a0a00"/><path d="M23 45q9-7 18 0" fill="none" stroke="#3a0a00" stroke-width="3" stroke-linecap="round"/>'),
  peace: S('<path d="M26 50V30l-6-12a3 3 0 0 1 5-3l6 11 1-14a3 3 0 0 1 6 0v18l4 4v11a5 5 0 0 1-5 5z" fill="#ffd9a8" stroke="#8a5a2a" stroke-width="2" stroke-linejoin="round"/>'),
  gold: S('<path d="M32 12 46 26 32 50 18 26z" fill="#ffcc33" stroke="#7a5a12" stroke-width="2" stroke-linejoin="round"/><path d="M18 26h28M32 12l-5 14 5 24 5-24z" fill="none" stroke="#7a5a12" stroke-width="1.5"/>'),
};
export const STICKER_NAMES = Object.keys(STICKERS);

export const EMOJI = ['😀', '😂', '🤣', '😅', '😎', '🤔', '😏', '😱', '😭', '😡', '🥳', '🤯', '😴', '🙃', '😇', '🤝', '👍', '👎', '👏', '🙌', '💪', '🙏', '👀', '🔥', '💥', '⚔️', '🛡️', '🏹', '🏰', '👑', '💰', '💎', '🪓', '🐉', '💀', '☠️', '🏆', '🎯', '🎉', '❤️', '💔', '⭐', '⚡', '🌊', '🌲', '⛰️', '🚩', '🏳️', '🤖', '🧠', 'gg', 'wp'];
