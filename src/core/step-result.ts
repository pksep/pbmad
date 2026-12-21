import { isRecord } from '../shared/guards.js';
import type { StepResult, StepResultFact, StepResultSource, StepStatus } from '../shared/types.js';

export const MAX_STEP_RESULT_FILE_BYTES = 8192;
export const MAX_STEP_RESULT_BYTES = 4096;

export function canSaveStepResult(status: StepStatus): boolean {
  return status === 'success' || status === 'failure';
}

function line(value: unknown, limit: number, field: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || Buffer.byteLength(text) > limit || /[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u.test(text)) {
    throw new Error(`${field}: нужна одна строка до ${limit} байт UTF-8`);
  }
  return text;
}

function validateFields(value: unknown, fields: string[], label: string): Record<string, unknown> {
  if (!isRecord(value) || Object.keys(value).some(key => !fields.includes(key))) {
    throw new Error(`${label}: ожидается объект с полями ${fields.join(', ')}`);
  }
  return value;
}

function list<T>(value: unknown, limit: number, field: string, parse: (item: unknown) => T): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit) throw new Error(`${field}: допускается до ${limit} элементов`);
  return value.map(parse);
}

function parseSource(value: unknown): StepResultSource {
  const source = validateFields(value, ['path', 'line'], 'source');
  const path = line(source.path, 220, 'source.path').replaceAll('\\', '/');
  if (/[:<>*?|"`]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('source.path: укажите путь относительно корня репозитория без переходов в родительский каталог');
  }
  if (source.line === undefined) return { path };
  if (typeof source.line !== 'number' || !Number.isSafeInteger(source.line) || source.line < 1) {
    throw new Error('source.line: нужен положительный целый номер строки');
  }
  return { path, line: source.line };
}

function parseFact(value: unknown): StepResultFact {
  const fact = validateFields(value, ['text', 'source'], 'fact');
  const text = line(fact.text, 360, 'fact.text');
  return fact.source === undefined ? { text } : { text, source: parseSource(fact.source) };
}

export function parseStepResult(value: unknown): StepResult {
  const record = validateFields(value, ['summary', 'facts', 'openQuestions'], 'Результат шага');
  const result = {
    summary: line(record.summary, 420, 'summary'),
    facts: list(record.facts, 8, 'facts', parseFact),
    openQuestions: list(record.openQuestions, 4, 'openQuestions', item => line(item, 240, 'openQuestions')),
  };
  if (Buffer.byteLength(JSON.stringify(result)) > MAX_STEP_RESULT_BYTES) {
    throw new Error(`Результат шага превышает лимит ${MAX_STEP_RESULT_BYTES} байт UTF-8`);
  }
  return result;
}
