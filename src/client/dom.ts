import type { StepStatus } from '../shared/types.js';
import { statusIcon } from './icons.js';

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  if (className !== undefined) {
    node.className = className;
  }

  return node;
}

export function textSpan(className: string, text: string): HTMLSpanElement {
  const node = element('span', className);

  node.textContent = text;

  return node;
}

export function icon(status: StepStatus): HTMLElement {
  const wrapper = element('span', `status status--${status}`);

  wrapper.innerHTML = statusIcon(status);

  return wrapper;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
