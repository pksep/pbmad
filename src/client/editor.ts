import { renderMarkdown } from './markdown.js';

export type EditorMode = 'split' | 'edit' | 'preview';

export interface EditorElements {
  body: HTMLElement;
  input: HTMLTextAreaElement;
  preview: HTMLElement;
  empty: HTMLElement;
}

export class Editor {
  private readonly elements: EditorElements;
  private readonly onInput: (text: string) => void;
  private mode: EditorMode = 'split';

  public constructor(elements: EditorElements, onInput: (text: string) => void) {
    this.elements = elements;
    this.onInput = onInput;

    elements.input.addEventListener('input', () => {
      this.renderPreview();
      this.onInput(elements.input.value);
    });
  }

  public getText(): string {
    return this.elements.input.value;
  }

  public getMode(): EditorMode {
    return this.mode;
  }

  public setMode(mode: EditorMode): void {
    this.mode = mode;
    this.elements.body.dataset.mode = mode;
  }

  public showFile(text: string): void {
    this.elements.body.dataset.empty = 'false';
    this.elements.input.value = text;
    this.elements.input.scrollTop = 0;
    this.renderPreview();
  }

  public showEmpty(): void {
    this.elements.body.dataset.empty = 'true';
    this.elements.input.value = '';
    this.elements.preview.replaceChildren();
  }

  public setText(text: string): void {
    const scrollTop = this.elements.input.scrollTop;

    this.elements.input.value = text;
    this.elements.input.scrollTop = scrollTop;
    this.renderPreview();
  }

  public revealSection(stepId: string): void {
    const input = this.elements.input;
    const start = sectionStart(input.value, stepId);

    if (start === null) {
      return;
    }

    const end = sectionEnd(input.value, start);
    const lineHeight = Number.parseFloat(window.getComputedStyle(input).lineHeight) || 20;

    input.setSelectionRange(start, end);
    input.scrollTop = Math.max(0, countLines(input.value, start) * lineHeight - lineHeight * 2);

    const heading = Array.from(this.elements.preview.querySelectorAll('h2')).find(
      (item) => item.textContent?.trim() === stepId,
    );

    if (heading !== undefined) {
      heading.scrollIntoView({ block: 'start' });
    }
  }

  private renderPreview(): void {
    this.elements.preview.innerHTML = renderMarkdown(this.elements.input.value);
  }
}

function sectionStart(text: string, stepId: string): number | null {
  const escaped = stepId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^##\\s+${escaped}\\s*$`, 'm').exec(text);

  return match === null ? null : match.index;
}

function sectionEnd(text: string, start: number): number {
  const lineBreak = text.indexOf('\n', start);

  if (lineBreak === -1) {
    return text.length;
  }

  const next = /^##\s+/m.exec(text.slice(lineBreak + 1));

  return next === null ? text.length : lineBreak + 1 + next.index;
}

function countLines(text: string, until: number): number {
  let lines = 0;

  for (let index = text.indexOf('\n'); index !== -1 && index < until; index = text.indexOf('\n', index + 1)) {
    lines += 1;
  }

  return lines;
}
