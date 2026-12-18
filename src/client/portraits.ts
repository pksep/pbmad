const PORTRAIT_BODIES: Record<string, string> = {
  jim: [
    '<rect width="40" height="40" rx="10" fill="#1f4e79"/>',
    '<path d="M6 40c1-7 6-10 14-10s13 3 14 10z" fill="#2f6fb5"/>',
    '<path d="M16 30l4 5 4-5z" fill="#f5f5f0"/>',
    '<circle cx="20" cy="21" r="10" fill="#f4cfa6"/>',
    '<path d="M10 20c0-7 4-11 10-11s10 4 10 11c-2-4-5-5-9-5-2 0-3 1-5 0-3-1-5 2-6 5z" fill="#7a4a21"/>',
    '<circle cx="16" cy="22" r="1.4" fill="#2b1d12"/><circle cx="24" cy="22" r="1.4" fill="#2b1d12"/>',
    '<circle cx="13.5" cy="25" r="1" fill="#e9a98a"/><circle cx="26.5" cy="25" r="1" fill="#e9a98a"/>',
    '<path d="M16.5 26.5q3.5 2.5 7 0" fill="none" stroke="#8a4b2a" stroke-width="1.4" stroke-linecap="round"/>',
  ].join(''),
  livesey: [
    '<rect width="40" height="40" rx="10" fill="#243a35"/>',
    '<path d="M6 40c1-7 6-10 14-10s13 3 14 10z" fill="#1c1c22"/>',
    '<path d="M17 30l3 6 3-6z" fill="#f1f1ec"/>',
    '<ellipse cx="20" cy="20" rx="8" ry="11" fill="#ecc9a4"/>',
    '<path d="M12 17c0-6 3-9 8-9s8 3 8 9c-1-3-3-5-8-5s-7 2-8 5z" fill="#4a4a52"/>',
    '<rect x="11.3" y="18" width="2" height="7" rx="1" fill="#4a4a52"/><rect x="26.7" y="18" width="2" height="7" rx="1" fill="#4a4a52"/>',
    '<circle cx="16" cy="20" r="3.2" fill="none" stroke="#e6e6e6" stroke-width="1.1"/><circle cx="24" cy="20" r="3.2" fill="none" stroke="#e6e6e6" stroke-width="1.1"/>',
    '<path d="M19.2 20h1.6" stroke="#e6e6e6" stroke-width="1.1"/>',
    '<circle cx="16" cy="20" r="1" fill="#2b1d12"/><circle cx="24" cy="20" r="1" fill="#2b1d12"/>',
    '<path d="M20 22.5v3.5" stroke="#c99b78" stroke-width="1.2" stroke-linecap="round"/>',
    '<path d="M17.5 28h5" stroke="#8a4b2a" stroke-width="1.3" stroke-linecap="round"/>',
  ].join(''),
  trelawney: [
    '<rect width="40" height="40" rx="10" fill="#4a2f1f"/>',
    '<path d="M5 40c1-7 6-10 15-10s14 3 15 10z" fill="#8c2f2a"/>',
    '<path d="M16 30q4 6 8 0z" fill="#f5f5f0"/>',
    '<circle cx="20" cy="24" r="11" fill="#f0c39a"/>',
    '<path d="M6 15l5-8 9 3 9-3 5 8c-6 3-22 3-28 0z" fill="#17171c"/>',
    '<path d="M8 15c5 2 19 2 24 0" fill="none" stroke="#c9a24a" stroke-width="1.2"/>',
    '<circle cx="15.5" cy="23" r="1.3" fill="#2b1d12"/><circle cx="24.5" cy="23" r="1.3" fill="#2b1d12"/>',
    '<circle cx="12.5" cy="27" r="2" fill="#e59a86"/><circle cx="27.5" cy="27" r="2" fill="#e59a86"/>',
    '<path d="M16.5 28.5q3.5 2 7 0" fill="none" stroke="#8a4b2a" stroke-width="1.4" stroke-linecap="round"/>',
    '<path d="M15 32q5 2.5 10 0" fill="none" stroke="#d9a57e" stroke-width="1.2" stroke-linecap="round"/>',
  ].join(''),
  smollett: [
    '<rect width="40" height="40" rx="10" fill="#1d2b3a"/>',
    '<path d="M6 40c1-7 6-10 14-10s13 3 14 10z" fill="#234a7a"/>',
    '<path d="M9 33h5M26 33h5" stroke="#c9a24a" stroke-width="2" stroke-linecap="round"/>',
    '<rect x="11" y="13" width="18" height="19" rx="8" fill="#e9c29c"/>',
    '<path d="M5 14l6-8 9 3 9-3 6 8c-6 3-24 3-30 0z" fill="#14161c"/>',
    '<path d="M7 14c6 2.5 20 2.5 26 0" fill="none" stroke="#c9a24a" stroke-width="1.3"/>',
    '<path d="M13.5 19.5l4 1.5M26.5 19.5l-4 1.5" stroke="#3a2a1c" stroke-width="1.5" stroke-linecap="round"/>',
    '<circle cx="15.5" cy="22.5" r="1.3" fill="#2b1d12"/><circle cx="24.5" cy="22.5" r="1.3" fill="#2b1d12"/>',
    '<path d="M15 27.5q5-2.5 10 0q-5 1.5-10 0z" fill="#3a2a1c"/>',
    '<path d="M17.5 30h5" stroke="#8a4b2a" stroke-width="1.2" stroke-linecap="round"/>',
  ].join(''),
  silver: [
    '<rect width="40" height="40" rx="10" fill="#3b1f1f"/>',
    '<path d="M5 40c1-7 6-10 15-10s14 3 15 10z" fill="#e8e2d0"/>',
    '<path d="M9 34h22M8 37h24" stroke="#2c4a6e" stroke-width="1.6"/>',
    '<circle cx="20" cy="23" r="11" fill="#e6b98f"/>',
    '<path d="M9.5 19c1-5 5-8 10.5-8s9.5 3 10.5 8c-4 2-17 2-21 0z" fill="#b5332b"/>',
    '<path d="M6 14l5-8 9 3 9-3 5 8c-6 3-22 3-28 0z" fill="#17171c"/>',
    '<circle cx="15" cy="23" r="1.4" fill="#2b1d12"/><circle cx="25" cy="23" r="1.4" fill="#2b1d12"/>',
    '<path d="M22.5 20q2.5-1.5 5 0" fill="none" stroke="#3a2a1c" stroke-width="1.4" stroke-linecap="round"/>',
    '<path d="M14.5 27.5q5.5 4.5 11 0z" fill="#ffffff"/>',
    '<path d="M14.5 27.5q5.5 4.5 11 0" fill="none" stroke="#7a3b25" stroke-width="1.2" stroke-linecap="round"/>',
    '<circle cx="13" cy="26.5" r="0.6" fill="#b98d68"/><circle cx="27" cy="26.5" r="0.6" fill="#b98d68"/>',
    '<circle cx="32" cy="30" r="3" fill="#3f9a4a"/><path d="M34 29.2l3 1-3 1z" fill="#f2c230"/>',
  ].join(''),
  'ben-gunn': [
    '<rect width="40" height="40" rx="10" fill="#2f3a22"/>',
    '<path d="M6 40c1-7 6-10 14-10s13 3 14 10z" fill="#6b5a3c"/>',
    '<path d="M9 18l-3-6 6 2-1-7 6 4 3-6 3 6 6-4-1 7 6-2-3 6z" fill="#6e5a45"/>',
    '<circle cx="20" cy="21" r="9.5" fill="#e3b48c"/>',
    '<path d="M10.5 22c0 8 4 13 9.5 13s9.5-5 9.5-13c-3 3-6 4-9.5 4s-6.5-1-9.5-4z" fill="#7a6650"/>',
    '<circle cx="16" cy="19.5" r="1.5" fill="#1d140c"/><circle cx="24" cy="19.5" r="1.5" fill="#1d140c"/>',
    '<circle cx="16.4" cy="19.1" r="0.5" fill="#ffffff"/><circle cx="24.4" cy="19.1" r="0.5" fill="#ffffff"/>',
    '<path d="M17.5 26q2.5 1.6 5 0" fill="none" stroke="#e3b48c" stroke-width="1.3" stroke-linecap="round"/>',
  ].join(''),
  flint: [
    '<rect width="40" height="40" rx="10" fill="#1f3a3a"/>',
    '<path d="M8 40c0-9 5-15 12-15s12 6 12 15z" fill="#3f9a4a"/>',
    '<circle cx="19" cy="19" r="9.5" fill="#4caf55"/>',
    '<path d="M10.5 15c1-5 4-7.5 8.5-7.5s7.5 2.5 8.5 7.5c-3 1.5-14 1.5-17 0z" fill="#c63a2f"/>',
    '<circle cx="16.5" cy="18" r="3" fill="#ffffff"/><circle cx="17" cy="18" r="1.4" fill="#1d140c"/>',
    '<path d="M22 16c5 0 8 3 8 7-3 0-6-1-8-3z" fill="#f2c230"/>',
    '<path d="M22.5 21c2 0 4 .6 5.5 2-2 1.5-4 1.5-5.5 0z" fill="#d99a1e"/>',
    '<path d="M13 30q6 4 12 0" fill="none" stroke="#2c7a36" stroke-width="1.4" stroke-linecap="round"/>',
  ].join(''),
  bones: [
    '<rect width="40" height="40" rx="10" fill="#2a2a33"/>',
    '<path d="M6 40c1-7 6-10 14-10s13 3 14 10z" fill="#3d4a5c"/>',
    '<circle cx="20" cy="22" r="10.5" fill="#d9ad86"/>',
    '<path d="M9.5 18c0-6 4-10 10.5-10s10.5 4 10.5 10c-5 2-16 2-21 0z" fill="#9c2f2a"/>',
    '<path d="M30 16l4 3-1 3-4-3z" fill="#9c2f2a"/>',
    '<path d="M10.5 24c1 7 4 11 9.5 11s8.5-4 9.5-11c-3 2-6 3-9.5 3s-6.5-1-9.5-3z" fill="#9a9a9f"/>',
    '<path d="M14 20.5h4M22 20.5h4" stroke="#2b1d12" stroke-width="1.5" stroke-linecap="round"/>',
    '<path d="M12.5 22.5l4 4" stroke="#a8503f" stroke-width="1.2" stroke-linecap="round"/>',
    '<path d="M17.5 27h5" stroke="#6b3a2a" stroke-width="1.3" stroke-linecap="round"/>',
  ].join(''),
};

export function portrait(key: string): string | null {
  const body = PORTRAIT_BODIES[key];

  if (body === undefined) {
    return null;
  }

  const attributes = `class="agent-avatar" data-portrait="${key}" viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"`;

  return `<svg ${attributes}>${body}</svg>`;
}
