import { renderMarkdown } from './markdown.js';

export type EditorMode = 'split' | 'edit' | 'preview';

export interface EditorElements {
  body: HTMLElement;
  input: HTMLTextAreaElement;
  preview: HTMLElement;
  empty: HTMLElement;
}

interface TextRange {
  start: number;
  end: number;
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

  public revealStep(stepId: string): void {
    const input = this.elements.input;
    const text = input.value;
    const range = stepEntryRange(text, stepId) ?? sectionRange(text, stepId);

    if (range === null) {
      return;
    }

    const lineHeight = Number.parseFloat(window.getComputedStyle(input).lineHeight) || 20;

    input.setSelectionRange(range.start, range.end);
    input.scrollTop = Math.max(0, countLines(text, range.start) * lineHeight - lineHeight * 2);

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

function stepEntryRange(text: string, stepId: string): TextRange | null {
  const escaped = escapeRegExp(stepId);
  const match = new RegExp(`^[ \\t]*-[ \\t]+id:[ \\t]*${escaped}[ \\t]*$`, 'm').exec(text);

  if (match === null) {
    return null;
  }

  const lineBreak = text.indexOf('\n', match.index);
  const rest = lineBreak === -1 ? '' : text.slice(lineBreak + 1);
  const next = new RegExp('^[ \\t]*-[ \\t]+id:|^---[ \\t]*$', 'm').exec(rest);

  return { start: match.index, end: next === null ? text.length : lineBreak + 1 + next.index };
}

function sectionRange(text: string, stepId: string): TextRange | null {
  const match = new RegExp(`^##\\s+${escapeRegExp(stepId)}\\s*$`, 'm').exec(text);

  if (match === null) {
    return null;
  }

  const lineBreak = text.indexOf('\n', match.index);

  if (lineBreak === -1) {
    return { start: match.index, end: text.length };
  }

  const next = /^##\s+/m.exec(text.slice(lineBreak + 1));

  return { start: match.index, end: next === null ? text.length : lineBreak + 1 + next.index };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countLines(text: string, until: number): number {
  let lines = 0;

  for (let index = text.indexOf('\n'); index !== -1 && index < until; index = text.indexOf('\n', index + 1)) {
    lines += 1;
  }

  return lines;
}
