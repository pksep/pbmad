import type { RunStatus } from '../shared/types.js';
import type { UiIconName } from './types.js';
import { statusIcon, uiIcon } from './icons.js';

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

export function icon(status: RunStatus): HTMLElement {
  const wrapper = element('span', `status status--${status}`);

  wrapper.innerHTML = statusIcon(status);

  return wrapper;
}

export function iconButton(name: UiIconName, title: string): HTMLButtonElement {
  const button = element('button', 'icon-button');

  button.type = 'button';
  button.title = title;
  button.innerHTML = uiIcon(name);

  return button;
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
