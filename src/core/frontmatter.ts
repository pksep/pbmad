import { parse as parseYaml } from 'yaml';

import { isRecord } from '../shared/guards.js';

export interface ParsedDocument {
  frontmatter: Record<string, unknown>;
  body: string;
  error: string | null;
}

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function parseDocument(raw: string): ParsedDocument {
  const match = FRONTMATTER_PATTERN.exec(raw);

  if (match === null) {
    return { frontmatter: {}, body: raw, error: null };
  }

  const block = match[1] ?? '';
  const body = raw.slice(match[0].length);

  try {
    const parsed: unknown = parseYaml(block);

    if (!isRecord(parsed)) {
      return { frontmatter: {}, body, error: 'frontmatter должен быть объектом ключ-значение' };
    }

    return { frontmatter: parsed, body, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return { frontmatter: {}, body, error: `не удалось разобрать frontmatter: ${message}` };
  }
}
