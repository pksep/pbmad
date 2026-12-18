import type { AgentProfile } from '../shared/types.js';
import { isImageAvatar } from '../shared/portraits.js';
import { portrait } from './portraits.js';

export function hashOf(text: string): number {
  let hash = 2166136261;

  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

interface Palette {
  background: string;
  body: string;
  accent: string;
  light: string;
  dark: string;
}

function palette(hue: number): Palette {
  return {
    background: `hsl(${hue} 38% 22%)`,
    body: `hsl(${(hue + 28) % 360} 58% 64%)`,
    accent: `hsl(${(hue + 170) % 360} 70% 62%)`,
    light: `hsl(${hue} 45% 90%)`,
    dark: '#0d1117',
  };
}

function robot(p: Palette): string {
  return (
    `<path d="M20 12V7" stroke="${p.body}" stroke-width="2"/><circle cx="20" cy="6" r="2.2" fill="${p.accent}"/>` +
    `<rect x="9" y="12" width="22" height="19" rx="5" fill="${p.body}"/>` +
    `<circle cx="15.5" cy="20" r="2.4" fill="${p.dark}"/><circle cx="24.5" cy="20" r="2.4" fill="${p.dark}"/>` +
    `<rect x="15" y="25" width="10" height="2" rx="1" fill="${p.dark}"/>`
  );
}

function cat(p: Palette): string {
  return (
    `<path d="M10 17l1.5-9 6.5 5zM30 17l-1.5-9-6.5 5z" fill="${p.body}"/>` +
    `<circle cx="20" cy="22.5" r="12" fill="${p.body}"/>` +
    `<circle cx="15.5" cy="21" r="1.8" fill="${p.dark}"/><circle cx="24.5" cy="21" r="1.8" fill="${p.dark}"/>` +
    `<path d="M18.6 24h2.8" stroke="${p.dark}" stroke-width="1.4" stroke-linecap="round"/>` +
    `<path d="M16.5 27q3.5 2.4 7 0" fill="none" stroke="${p.dark}" stroke-width="1.6" stroke-linecap="round"/>`
  );
}

function human(p: Palette): string {
  return (
    `<circle cx="20" cy="23.5" r="11" fill="${p.body}"/>` +
    `<path d="M9.2 20a10.8 10.8 0 0 1 21.6 0z" fill="${p.accent}"/>` +
    `<path d="M9 20h25" stroke="${p.accent}" stroke-width="2.4" stroke-linecap="round"/>` +
    `<circle cx="16" cy="24.5" r="1.7" fill="${p.dark}"/><circle cx="24" cy="24.5" r="1.7" fill="${p.dark}"/>` +
    `<path d="M16.5 29q3.5 2.6 7 0" fill="none" stroke="${p.dark}" stroke-width="1.6" stroke-linecap="round"/>`
  );
}

function alien(p: Palette): string {
  return (
    `<path d="M14 13l-3-6M26 13l3-6" stroke="${p.body}" stroke-width="2" stroke-linecap="round"/>` +
    `<circle cx="11" cy="6.5" r="2" fill="${p.accent}"/><circle cx="29" cy="6.5" r="2" fill="${p.accent}"/>` +
    `<ellipse cx="20" cy="23.5" rx="11" ry="12" fill="${p.body}"/>` +
    `<ellipse cx="15.5" cy="21.5" rx="3" ry="3.8" fill="${p.dark}"/><ellipse cx="24.5" cy="21.5" rx="3" ry="3.8" fill="${p.dark}"/>` +
    `<circle cx="20" cy="29.5" r="1.6" fill="${p.dark}"/>`
  );
}

function bear(p: Palette): string {
  return (
    `<circle cx="11" cy="13.5" r="4.5" fill="${p.body}"/><circle cx="29" cy="13.5" r="4.5" fill="${p.body}"/>` +
    `<circle cx="20" cy="22.5" r="12" fill="${p.body}"/>` +
    `<circle cx="15.5" cy="20.5" r="1.8" fill="${p.dark}"/><circle cx="24.5" cy="20.5" r="1.8" fill="${p.dark}"/>` +
    `<ellipse cx="20" cy="26.5" rx="4.6" ry="3.6" fill="${p.light}"/><circle cx="20" cy="25.2" r="1.3" fill="${p.dark}"/>`
  );
}

function owl(p: Palette): string {
  return (
    `<path d="M10 13l4 4M30 13l-4 4" stroke="${p.body}" stroke-width="3.4" stroke-linecap="round"/>` +
    `<ellipse cx="20" cy="22.5" rx="12" ry="13" fill="${p.body}"/>` +
    `<circle cx="15" cy="20.5" r="4.6" fill="${p.light}"/><circle cx="25" cy="20.5" r="4.6" fill="${p.light}"/>` +
    `<circle cx="15" cy="20.5" r="2" fill="${p.dark}"/><circle cx="25" cy="20.5" r="2" fill="${p.dark}"/>` +
    `<path d="M18.2 25h3.6L20 28.6z" fill="${p.accent}"/>`
  );
}

const CHARACTERS: ReadonlyArray<(p: Palette) => string> = [robot, cat, human, alien, bear, owl];

export function agentAvatar(id: string): string {
  const colors = palette(hashOf(id) % 360);
  const character = CHARACTERS[hashOf(`${id}#character`) % CHARACTERS.length] ?? robot;
  const attributes = 'class="agent-avatar" data-portrait="auto" viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"';

  return `<svg ${attributes}><rect width="40" height="40" rx="10" fill="${colors.background}"/>${character(colors)}</svg>`;
}

export function agentPortrait(agent: AgentProfile): string {
  const custom = agent.avatar === null ? null : portrait(agent.avatar);

  return custom ?? agentAvatar(agent.id);
}

export function setAvatar(host: HTMLElement, agent: AgentProfile, projectId: string | null): void {
  const hasImage = projectId !== null && agent.avatar !== null && isImageAvatar(agent.avatar);
  const assetPath = hasImage ? `agents/${agent.avatar}` : null;

  if (assetPath === null || projectId === null) {
    host.innerHTML = agentPortrait(agent);

    return;
  }

  const image = document.createElement('img');

  image.className = 'agent-image';
  image.alt = '';
  image.addEventListener('error', () => {
    host.innerHTML = agentPortrait(agent);
  });
  image.src = `/api/asset?project=${encodeURIComponent(projectId)}&path=${encodeURIComponent(assetPath)}`;
  host.replaceChildren(image);
}
