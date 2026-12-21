import type { ParsedDocument } from './types.js';
import { parse as parseYaml } from 'yaml';

import { isRecord } from '../shared/guards.js';

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function stepSections(body: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let section: string[] | undefined;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = /^##\s+(.+)$/.exec(line)?.[1];
    if (heading) {
      section = undefined;
      if (!sections.has(heading)) {
        section = [];
        sections.set(heading, section);
      }
    } else if (line) {
      section?.push(line);
    }
  }
  return sections;
}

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
