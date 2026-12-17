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
