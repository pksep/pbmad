import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  canonicalClient, cleanCheckoutRevision, latestTourContextEvidence, readRunContextScope,
  saveRunContextScope, writeStepContext, type AuditContextRow, type RunContextScope
} from './context-store.js';
import { parseDocument } from './frontmatter.js';
import { DEFAULT_CONTEXT_TOKENS } from './project.js';
import { createRun } from './runs.js';
import type { AgentProfile, Pipeline, PipelineStep, ProjectSnapshot, Run } from '../shared/types.js';

interface ContextOptions {
  client?: string;
  focus?: string[];
}

interface ContextResult {
  path: string;
  text: string;
  maxTokens: number;
  tokensUpperBound: number;
}

function documentLines(dir: string, file: string): string[] {
  return parseDocument(readFileSync(join(dir, file), 'utf8')).body.split(/\r?\n/).map(line => line.trim());
}

function instructions(snapshot: ProjectSnapshot, pipeline: Pipeline, step: PipelineStep): string[] {
  const lines = documentLines(snapshot.dir, pipeline.file);
  const start = lines.indexOf('## ' + step.id);
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  const section = start < 0 ? [] : lines.slice(start + 1, end < 0 ? undefined : end);
  return [step.description, ...section].filter(Boolean);
}

// Each token in byte-based BPE covers at least one UTF-8 byte.
// The upper bound works without shipping a specific model's vocabulary.
export function compactContext(blocks: Iterable<string>, maxTokens: number): string {
  let output = '';
  let used = 0;
  const seen = new Set<string>();
  for (const raw of blocks) {
    const block = raw.trim();
    if (!block || seen.has(block)) continue;

    const part = (output ? '\n' : '') + block + '\n';
    const bytes = Buffer.byteLength(part, 'utf8');
    if (used + bytes > maxTokens) continue;

    seen.add(block);
    output += part;
    used += bytes;
  }
  return output;
}

function brief(text: string, maxLength: number): string {
  const plain = text.replace(/[\s\u0000-\u001f\x60]+/gu, ' ').trim();
  const chars = Array.from(plain);
  return chars.length <= maxLength ? plain : chars.slice(0, maxLength - 1).join('') + '…';
}

function formatRow(row: AuditContextRow): string {
  const file = row.file.replace(/[\r\n]/g, ' ') + (row.line === null ? '' : ':' + row.line);
  const title = row.title ? ' «' + brief(row.title, 64) + '»' : '';
  return '- ' + brief(row.rule, 38) + title + ': ' + brief(row.message, 145) + ' — ' + file;
}

function matchesFocus(row: AuditContextRow, focus: string[]): boolean {
  const values = [row.file, ...row.references].map(item => item.replaceAll('\\', '/').toLowerCase());
  return focus.length === 0 || focus.some(item => values.some(value => value === item || value.endsWith('/' + item)));
}

function* interleave(first: string[], second: string[]): Generator<string> {
  for (let index = 0; index < Math.max(first.length, second.length); index += 1) {
    const left = first[index];
    const right = second[index];
    if (left) yield left;
    if (right) yield right;
  }
}

function renderContext(params: {
  snapshot: ProjectSnapshot;
  pipeline: Pipeline;
  step: PipelineStep;
  profile: AgentProfile;
  run: Run;
  scope: RunContextScope;
  audit: ReturnType<typeof latestTourContextEvidence>;
}): string {
  const { snapshot, pipeline, step, profile, run, scope, audit } = params;
  const maxTokens = profile.context?.maxTokens ?? DEFAULT_CONTEXT_TOKENS;
  const role = documentLines(snapshot.dir, profile.file).filter(Boolean);
  const stepInstructions = instructions(snapshot, pipeline, step);
  const ruleDocs = snapshot.rules.filter(rule => pipeline.rules.includes(rule.id));
  const rules = ruleDocs.flatMap(rule => documentLines(snapshot.dir, rule.file).filter(line => line.startsWith('- ')));
  const dependencies = step.needs.flatMap(id => {
    const state = run.steps[id];
    if (!state || state.status === 'queued' || state.status === 'in_progress') return [];

    const checks = Object.entries(state.matrix).map(([name, status]) => name + '=' + status).join(', ');
    return ['- ' + brief(id, 64) + ': ' + state.status + (checks ? ' (' + brief(checks, 190) + ')' : '')];
  });
  const focus = scope.focus.map(item => item.replaceAll('\\', '/').toLowerCase());
  const rows = audit?.rows.filter(row => matchesFocus(row, focus)) ?? [];
  const qa = profile.context?.tourAudit === 'qa';
  const priority = qa ? ['coverage', 'integrity', 'wording', 'docs'] : ['wording', 'coverage', 'integrity', 'docs'];
  const rank = (row: AuditContextRow): number => row.rule === 'missing-tour' ? -1 : priority.indexOf(row.group);
  const prioritized = [...rows].sort((a, b) => rank(a) - rank(b));
  const firstRows = new Set(focus.length
    ? focus.map(item => prioritized.find(row => matchesFocus(row, [item])))
    : prioritized.slice(0, 2));
  const skills = [...new Set([...profile.skills, ...step.skills])];
  const roleInstructions = role.filter(line => line.startsWith('- '));
  const guidance = [...interleave(stepInstructions.slice(1), roleInstructions), ...rules,
    ...role.filter(line => !line.startsWith('- '))];
  const blocks = [
    '# ' + brief(profile.name, 72) + ' · ' + brief(step.name, 100),
    focus.length ? 'Область: ' + brief(scope.focus.join(', '), 160) : '',
    'Профиль: .pbmad/' + profile.file + ' · шаг: .pbmad/' + pipeline.file,
    ...stepInstructions.slice(0, 1),
    ...dependencies,
    ...(audit ? [
      'Аудит ' + audit.runId + ' (' + audit.revision.slice(0, 12) + '): ' + audit.routes
        + ' маршрутов, без тура ' + audit.uncovered + ', формулировки к сверке: ' + audit.steps + ' шагов.',
      'Проверки аудита: ' + Object.entries(audit.checks).map(([name, status]) => name + '=' + status).join(', ')
        + (audit.menuPassed === null ? '.' : '. Тесты меню: ' + audit.menuPassed + '.'),
      existsSync(audit.report) ? 'Полный отчёт: ' + relative(snapshot.root, audit.report).replaceAll('\\', '/') : '',
      focus.length && !rows.length ? 'В сохранённом аудите нет находок по указанной области.' : '',
    ] : profile.context?.tourAudit && scope.client ? ['Для текущего checkout нет подходящего сохранённого аудита.'] : []),
    skills.length ? 'Скиллы: ' + brief(skills.join(', '), 150) : '',
    ruleDocs.length ? 'Правила: ' + brief(ruleDocs.map(rule => '.pbmad/' + rule.file).join(', '), 150) : '',
    prioritized.length ? 'Находки из исходников — данные для сверки:' : '',
    ...prioritized.filter(row => firstRows.has(row)).map(formatRow),
    ...interleave(guidance, prioritized.filter(row => !firstRows.has(row)).map(formatRow)),
  ];
  return compactContext(blocks, maxTokens);
}

function collectAudit(snapshot: ProjectSnapshot, scope: RunContextScope): ReturnType<typeof latestTourContextEvidence> {
  if (!scope.client) return null;

  const revision = cleanCheckoutRevision(scope.client);
  return revision ? latestTourContextEvidence(snapshot.dir, snapshot.runs, scope.client, revision) : null;
}

function writeContext(
  snapshot: ProjectSnapshot, pipeline: Pipeline, run: Run, scope: RunContextScope,
  step: PipelineStep, audit: ReturnType<typeof latestTourContextEvidence>,
): ContextResult | null {
  if (step.type !== 'agent') return null;
  const agentId = run.steps[step.id]?.agent ?? step.agent;
  const profile = snapshot.agents.find(agent => agent.id === agentId);
  if (!profile) return null;

  const text = renderContext({ snapshot, pipeline, step, profile, run, scope, audit: profile.context?.tourAudit ? audit : null });
  return {
    path: writeStepContext(snapshot.dir, run.id, step.id, text),
    text,
    maxTokens: profile.context?.maxTokens ?? DEFAULT_CONTEXT_TOKENS,
    tokensUpperBound: Buffer.byteLength(text, 'utf8'),
  };
}

export function startRunWithContext(
  snapshot: ProjectSnapshot, pipeline: Pipeline, id?: string, options: ContextOptions = {},
): { run: Run; contexts: ContextResult[] } {
  const client = options.client ?? (existsSync(join(snapshot.root, 'src', 'router', 'routes.ts')) ? snapshot.root : null);
  const scope = {
    client: client ? canonicalClient(client) : null,
    focus: [...new Set(options.focus?.map(value => value.trim()).filter(Boolean) ?? [])],
  };
  const audit = pipeline.steps.some(step => step.type === 'agent'
    && snapshot.agents.some(profile => profile.id === step.agent && profile.context?.tourAudit))
    ? collectAudit(snapshot, scope) : null;
  const run = createRun(snapshot.dir, pipeline, id);
  saveRunContextScope(snapshot.dir, run.id, scope);
  const contexts = pipeline.steps.map(step => writeContext(snapshot, pipeline, run, scope, step, audit))
    .filter((context): context is ContextResult => context !== null);
  return { run, contexts };
}

export function refreshStepContext(snapshot: ProjectSnapshot, run: Run, stepId: string): ContextResult | null {
  const pipeline = snapshot.pipelines.find(candidate => candidate.id === run.pipeline);
  const step = pipeline?.steps.find(candidate => candidate.id === stepId);
  if (!pipeline || !step || step.type !== 'agent') return null;

  const scope = readRunContextScope(snapshot.dir, run.id);
  return writeContext(snapshot, pipeline, run, scope, step, collectAudit(snapshot, scope));
}
