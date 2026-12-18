import type { StepStatus } from '../shared/types.js';

export const STATUS_LABELS: Record<StepStatus, string> = {
  queued: 'ожидает',
  in_progress: 'выполняется',
  waiting: 'ждёт подтверждения',
  success: 'успешно',
  failure: 'ошибка',
  skipped: 'пропущен',
  cancelled: 'отменён',
};

export const TIER_COLORS: Record<string, string> = {
  strong: '#a371f7',
  balanced: '#58a6ff',
  cheap: '#3fb950',
};

export function statusIcon(status: StepStatus): string {
  switch (status) {
    case 'success':
      return svg(
        '<circle cx="8" cy="8" r="7" fill="#3fb950"/>' +
          '<path d="M5 8.3l2 2 4-4.3" fill="none" stroke="#0d1117" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      );
    case 'failure':
      return svg(
        '<circle cx="8" cy="8" r="7" fill="#f85149"/>' +
          '<path d="M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/>',
      );
    case 'in_progress':
      return svg(
        '<circle cx="8" cy="8" r="6.5" fill="none" stroke="rgba(210,153,34,.28)" stroke-width="2"/>' +
          '<path class="spin" d="M8 1.5a6.5 6.5 0 0 1 6.5 6.5" fill="none" stroke="#d29922" stroke-width="2" stroke-linecap="round"/>',
      );
    case 'waiting':
      return svg('<circle cx="8" cy="8" r="4" fill="#d29922"/>');
    case 'skipped':
      return svg(
        '<circle cx="8" cy="8" r="6.5" fill="none" stroke="#6e7681" stroke-width="1.5"/>' +
          '<path d="M4.2 11.8l7.6-7.6" stroke="#6e7681" stroke-width="1.5"/>',
      );
    case 'cancelled':
      return svg(
        '<circle cx="8" cy="8" r="7" fill="#6e7681"/>' +
          '<path d="M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6" stroke="#0d1117" stroke-width="1.6" stroke-linecap="round"/>',
      );
    default:
      return svg('<circle cx="8" cy="8" r="6.5" fill="none" stroke="#6e7681" stroke-width="1.5"/>');
  }
}

export function documentIcon(): string {
  return svg(
    '<path d="M4 1.5h5l3 3v10H4z" fill="none" stroke="#8b949e" stroke-width="1.3" stroke-linejoin="round"/>' +
      '<path d="M9 1.5v3h3M6 8h4M6 10.5h4" fill="none" stroke="#8b949e" stroke-width="1.3" stroke-linecap="round"/>',
  );
}

function svg(body: string): string {
  return `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${body}</svg>`;
}

export type SaveState = 'saved' | 'saving' | 'error' | 'conflict';

const UI_ICON_BODIES = {
  panel: '<rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="M10 2.5v11"/>',
  play: '<path d="M4.5 3l8 5-8 5z" fill="currentColor"/>',
  split: '<rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="M8 2.5v11"/>',
  edit: '<path d="M2.5 13.5l.6-3 7.6-7.6 2.4 2.4-7.6 7.6z"/><path d="M9.5 4l2.4 2.4"/>',
  preview: '<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
  saved: '<path d="M3 8.5l3 3 7-7"/>',
  error: '<circle cx="8" cy="8" r="6.5"/><path d="M8 4.8v3.6M8 11.2v.1"/>',
  conflict: '<path d="M8 2l6.5 11.5h-13z"/><path d="M8 6.5v3M8 11.4v.1"/>',
  trash: '<path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 6.5v5M9.5 6.5v5"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  check: '<path d="M3 8.5l3 3 7-7"/>',
} as const;

export type UiIconName = keyof typeof UI_ICON_BODIES;

export function uiIcon(name: UiIconName): string {
  const body = UI_ICON_BODIES[name];
  const attributes = 'viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

  return `<svg class="ui-icon" ${attributes}>${body}</svg>`;
}

export function saveStatusIcon(state: SaveState): string {
  switch (state) {
    case 'saved':
      return uiIcon('saved');
    case 'saving':
      return svg(
        '<circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="2"/>' +
          '<path class="spin" d="M8 1.5a6.5 6.5 0 0 1 6.5 6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      );
    case 'error':
      return uiIcon('error');
    case 'conflict':
      return uiIcon('conflict');
  }
}
