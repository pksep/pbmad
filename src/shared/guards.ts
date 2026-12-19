import type { ProjectInfo } from './types.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isProjectInfo(value: unknown): value is ProjectInfo {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && typeof value.root === 'string' && typeof value.dir === 'string';
}

export function isEditableFile(path: string): boolean {
  return /^(rules|pipelines)\/.+\.md$/i.test(path);
}
