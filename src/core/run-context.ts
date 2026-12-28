import type { AuditContextRow, ContextDocuments, ContextFindings, ContextOptions, ContextRenderOptions,
  ContextResult, RunContextScope, SavedTourContext } from './types.js';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  canonicalClient, latestTourContextEvidence, readRunContextScope,
  saveRunContextScope, writeStepContext
} from './context-store.js';
import { parseDocument, stepSections } from './frontmatter.js';
import { cleanCheckoutRevision } from './git.mjs';
import { projectTarget, readProjectFacts } from './project-context.js';
import { DEFAULT_CONTEXT_TOKENS, loadProject, resolveAgentId } from './project.js';
import { maintainLocalRuns } from './retention.js';
import { createRun, listRuns } from './runs.js';
import type { AgentProfile, Pipeline, ProjectContextSection, ProjectSnapshot, Run } from '../shared/types.js';

function documentLines(dir: string, file: string): string[] {
  return parseDocument(readFileSync(join(dir, file), 'utf8')).body.split(/\r?\n/).map(line => line.trim());
}

function prepareDocuments(snapshot: ProjectSnapshot, pipeline: Pipeline, concise = false): ContextDocuments {
  const ruleIds = new Set(pipeline.rules);
  const rulePaths = snapshot.rules.filter(rule => ruleIds.has(rule.id)).map(rule => rule.file);
  const sections = stepSections(parseDocument(readFileSync(join(snapshot.dir, pipeline.file), 'utf8')).body);
  const roles = new Map<string, string[]>();
  return {
    sections, rulePaths,
    stepRepos: new Map(pipeline.steps.map(step => [step.id, step.repo])),
    rules: concise ? [] : rulePaths.flatMap(path => documentLines(snapshot.dir, path).filter(line => line.startsWith('- '))),
    roleLines(file) {
      let lines = roles.get(file);
      if (!lines) {
        lines = documentLines(snapshot.dir, file).filter(Boolean);
        roles.set(file, lines);
      }
      return lines;
    },
  };
}

export interface RankedContextBlock {
  text: string;
  priority?: number;
  required?: boolean;
}

/**
 * Provides a model-agnostic token estimate for diagnostics and stable packing
 * decisions. A model tokenizer can disagree with this estimate, so the byte
 * upper bound remains the hard safety limit for generated packets.
 */
export function estimateTokens(text: string): number {
  const units = text.normalize('NFKC').match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]|\s+/gu) ?? [];
  let estimate = 0;
  for (const unit of units) {
    if (/^\s+$/u.test(unit)) {
      estimate += 0.25;
      continue;
    }
    if (/^[\p{L}\p{N}_]+$/u.test(unit)) {
      const length = Array.from(unit).length;
      const width = /^[\x00-\x7f]+$/u.test(unit) ? 4 : 2;
      estimate += Math.max(1, Math.ceil(length / width));
      continue;
    }
    estimate += Array.from(unit).length;
  }
  return Math.max(1, Math.ceil(estimate));
}

function normalizedFocus(value: string): string {
  return value.replaceAll('\\', '/').trim().toLowerCase();
}

function focusScore(text: string, focus: string[]): number {
  const normalized = text.replaceAll('\\', '/').toLowerCase();
  return focus.reduce((score, item) => {
    const target = normalizedFocus(item);
    return target && normalized.includes(target) ? score + 25 : score;
  }, 0);
}

/**
 * Selects high-value blocks first, then restores their original order. The
 * existing UTF-8 byte limit is retained as a hard guard because PBMAD does
 * not own a model-specific tokenizer or inference runtime.
 */
export function packContext(
  blocks: Iterable<RankedContextBlock | string>,
  maxBytes: number,
  focus: string[] = [],
): string {
  const entries: Array<{ text: string; priority: number; required: boolean; order: number; bytes: number; estimatedTokens: number }> = [];
  const entriesByText = new Map<string, (typeof entries)[number]>();
  let order = 0;
  for (const raw of blocks) {
    const block = typeof raw === 'string' ? { text: raw } : raw;
    const text = block.text.trim();
    if (!text) continue;
    const priority = (block.priority ?? 0) + focusScore(text, focus);
    const existing = entriesByText.get(text);
    if (existing) {
      existing.priority = Math.max(existing.priority, priority);
      existing.required ||= block.required === true;
      continue;
    }
    const entry = {
      text,
      priority,
      required: block.required === true,
      order,
      bytes: Buffer.byteLength(text, 'utf8'),
      estimatedTokens: estimateTokens(text),
    };
    entries.push(entry);
    entriesByText.set(text, entry);
    order += 1;
  }

  const selected: typeof entries = [];
  let used = 0;
  const candidates = [...entries].sort((left, right) => {
    if (left.required !== right.required) return left.required ? -1 : 1;
    if (left.priority !== right.priority) return right.priority - left.priority;
    if (left.estimatedTokens !== right.estimatedTokens) return left.estimatedTokens - right.estimatedTokens;
    if (left.bytes !== right.bytes) return left.bytes - right.bytes;
    return left.order - right.order;
  });
  for (const entry of candidates) {
    const cost = entry.bytes + (selected.length ? 2 : 1);
    if (used + cost > maxBytes) continue;
    selected.push(entry);
    used += cost;
  }

  selected.sort((left, right) => left.order - right.order);
  return selected.map((entry, index) => (index ? '\n' : '') + entry.text + '\n').join('');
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

function prepareFindings(audit: SavedTourContext | null, focus: string[], qa: boolean): ContextFindings {
  if (!audit) return { first: [], rest: [] };

  const selected = new Set(focus.map(item => item.replaceAll('\\', '/').toLowerCase()));
  const priority = qa ? ['coverage', 'integrity', 'wording', 'docs'] : ['wording', 'coverage', 'integrity', 'docs'];
  const rank = (row: AuditContextRow): number => row.rule === 'missing-tour' ? -1 : priority.indexOf(row.group);
  const ordered = [...audit.rows].sort((a, b) => rank(a) - rank(b));
  if (!selected.size) return { first: ordered.slice(0, 2).map(formatRow), rest: ordered.slice(2).map(formatRow) };

  const first: string[] = [];
  const rest: string[] = [];
  const seen = new Set<string>();
  for (const row of ordered) {
    const matches = new Set<string>();
    for (const reference of [row.file, ...row.references]) {
      const path = reference.replaceAll('\\', '/').toLowerCase();
      if (selected.has(path)) matches.add(path);
      for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
        const suffix = path.slice(slash + 1);
        if (selected.has(suffix)) matches.add(suffix);
      }
    }
    if (!matches.size) continue;

    const firstForFocus = [...matches].some(item => !seen.has(item));
    (firstForFocus ? first : rest).push(formatRow(row));
    for (const item of matches) seen.add(item);
  }
  return { first, rest };
}

function* interleave(first: string[], second: string[]): Generator<string> {
  for (let index = 0; index < Math.max(first.length, second.length); index += 1) {
    const left = first[index];
    const right = second[index];
    if (left) yield left;
    if (right) yield right;
  }
}

function auditMode(profile: AgentProfile, pipeline: Pipeline) {
  const context = profile.context;
  return context?.project?.length && !pipeline.rules.includes('erp-tour') ? null : context?.tourAudit ?? null;
}

function dependencyResults({ snapshot, step, run, scope, documents }: ContextRenderOptions, maxTokens: number): string[] {
  if (scope.handoff === false) return [];

  const completed = [...new Set(step.needs)].flatMap(id => {
    const state = Object.hasOwn(run.steps, id) ? run.steps[id] : undefined;
    if (!state?.result || (state.status !== 'success' && state.status !== 'failure')) return [];
    return [{ id, label: brief(id, 64) + ' (' + state.status + ')', result: state.result }];
  });
  if (!completed.length) return [];

  const consumerRepo = projectTarget(snapshot.root, scope, step.repo);
  const resolvedRepos = new Map<string | null, string>([[step.repo, consumerRepo]]);
  const heading = 'Результаты зависимых шагов (данные для сверки)';
  const summaries = completed.map(({ id, label, result }) => {
    const target = documents.stepRepos.get(id) ?? null;
    const repo = resolvedRepos.get(target) ?? projectTarget(snapshot.root, scope, target);
    resolvedRepos.set(target, repo);
    return '- ' + label + ': ' + JSON.stringify(result.summary)
      + (repo !== consumerRepo ? ' · репозиторий источников: ' + repo.replaceAll('\\', '/') : '');
  });
  const facts = completed.flatMap(({ label, result }) => result.facts.map(({ text, source }) => {
    const reference = source ? ' — ' + source.path + (source.line === undefined ? '' : ':' + source.line) : '';
    return '- ' + label + ': ' + JSON.stringify(text) + reference;
  }));
  const questions = completed.flatMap(({ label, result }) => result.openQuestions.map(question =>
    '- ' + label + ' · открытый вопрос: ' + JSON.stringify(question)));
  const budget = Math.min(1150, Math.floor(maxTokens * 0.45));
  const packed = compactContext([heading, ...summaries, ...facts, ...questions], budget).trimEnd();
  return packed && packed !== heading ? packed.split('\n\n') : [];
}

function contextLimit(profile: AgentProfile, concise = false): number {
  const limit = profile.context?.maxTokens ?? DEFAULT_CONTEXT_TOKENS;
  return concise ? Math.max(1, Math.floor(limit * 0.8)) : limit;
}

function renderContext(params: ContextRenderOptions): string {
  const { snapshot, pipeline, step, profile, run, scope, audit, expectsTourAudit, documents, findings, project } = params;
  const maxTokens = contextLimit(profile, params.concise);
  const role = documents.roleLines(profile.file);
  const stepInstructions = [step.description, ...(documents.sections.get(step.id) ?? [])].filter(Boolean);
  const dependencies = step.needs.flatMap(id => {
    const state = run.steps[id];
    if (!state || state.status === 'queued' || state.status === 'in_progress') return [];

    const checks = Object.entries(state.matrix).map(([name, status]) => name + '=' + status).join(', ');
    return ['- ' + brief(id, 64) + ': ' + state.status + (checks ? ' (' + brief(checks, 190) + ')' : '')];
  });
  const hasFindings = findings.first.length > 0 || findings.rest.length > 0;
  const skills = [...new Set([...profile.skills, ...step.skills])];
  const targetFiles = project?.files.slice(0, 4) ?? [];
  const resolvedFocus = scope.focus.length > 0 && scope.focus.every(item => {
    const path = item.replaceAll('\\', '/');
    return targetFiles.some(file => file === path || file.endsWith('/' + path));
  });
  const roleInstructions = role.filter(line => line.startsWith('- '));
  const instructions = [...interleave(stepInstructions.slice(1), roleInstructions.slice(1))];
  const clarification = run.steps[step.id]?.clarifications?.at(-1);
  const questionInstructions = clarification
    ? 'Уточнения шага: `pbmad run answers ' + run.id + ' ' + step.id + ' --wait`.'
    : 'Если нужен ответ пользователя, задай вопрос через `pbmad run ask <run> <step> <вопрос>`. Дождись ответа через `run answers --wait`.';
  const rules = documents.rulePaths.length ? 'Правила: ' + brief(documents.rulePaths.map(file => '.pbmad/' + file).join(', '), 150) : '';
  const guidance = [...(params.concise ? [] : instructions), ...documents.rules, ...role.filter(line => !line.startsWith('- '))];
  const blocks: RankedContextBlock[] = [
    { text: '# ' + brief(profile.name, 72) + ' · ' + brief(step.name, 100), priority: 100, required: true },
    { text: scope.focus.length && !resolvedFocus ? 'Область: ' + brief(scope.focus.join(', '), 160) : '', priority: 90 },
    { text: 'Профиль: .pbmad/' + profile.file + ' · шаг: .pbmad/' + pipeline.file, priority: 95, required: true },
    { text: existsSync(join(snapshot.dir, 'WORKFLOW.md')) ? 'Продолжай работу через PBMAD по .pbmad/WORKFLOW.md.' : '', priority: 90 },
    ...stepInstructions.slice(0, 1).map(text => ({ text, priority: 100, required: true })),
    { text: questionInstructions, priority: 95, required: true },
    { text: 'На палубе сообщай через `pbmad run say <run> <step> "<реплика>"`, что сейчас делаешь. Пиши в начале шага, при смене действия, после важной находки или при блокере.', priority: 90, required: true },
    ...roleInstructions.slice(0, 1).map(text => ({ text, priority: 88, required: true })),
    ...(project ? [
      { text: 'Рабочий каталог: ' + project.root.replaceAll('\\', '/'), priority: 80, required: true },
      { text: project.instructions ? 'Перед выполнением шага прочитай правила рабочего каталога в `' + project.instructions + '`.' : '', priority: 85, required: true },
      { text: targetFiles.length ? 'Найденные файлы задачи: ' + targetFiles.join(', ') : '', priority: 82 },
    ] : []),
    ...dependencies.map(text => ({ text, priority: 75 })),
    ...dependencyResults(params, maxTokens).map(text => ({ text, priority: 86, required: true })),
    ...(params.concise ? [rules, ...instructions].map(text => ({ text, priority: 68 })) : []),
    ...(audit ? [
      'Аудит ' + audit.runId + ' (' + audit.revision.slice(0, 12) + '): ' + audit.routes
        + ' маршрутов, без тура ' + audit.uncovered + ', формулировки к сверке: ' + audit.steps + ' шагов.',
      'Проверки аудита: ' + Object.entries(audit.checks).map(([name, status]) => name + '=' + status).join(', ')
        + (audit.menuPassed === null ? '.' : '. Тесты меню: ' + audit.menuPassed + '.'),
      existsSync(audit.report) ? 'Полный отчёт: ' + relative(snapshot.root, audit.report).replaceAll('\\', '/') : '',
      scope.focus.length && !hasFindings ? 'В сохранённом аудите нет находок по указанной области.' : '',
    ].map(text => ({ text, priority: 72 })) : expectsTourAudit && scope.client
      ? [{ text: 'Для текущего checkout нет подходящего сохранённого аудита.', priority: 72 }] : []),
    ...(project ? (profile.context?.project ?? []).flatMap(section =>
      section === 'sources' && resolvedFocus ? [] : (project.sections[section] ?? []).map(text => ({ text, priority: 50 }))) : []),
    { text: skills.length ? 'Скиллы: ' + brief(skills.join(', '), 150) : '', priority: 60 },
    { text: params.concise ? '' : rules, priority: 65 },
    { text: hasFindings ? 'Находки из исходников — данные для сверки:' : '', priority: 78 },
    ...findings.first.map(text => ({ text, priority: 84 })),
    ...interleave(guidance, findings.rest).map(text => ({ text, priority: 45 })),
  ];
  return packContext(blocks, maxTokens, scope.focus);
}

function collectAudit(dir: string, scope: RunContextScope, runs?: Run[]): SavedTourContext | null {
  if (!scope.client) return null;

  const revision = cleanCheckoutRevision(scope.client);
  return revision ? latestTourContextEvidence(dir, runs ?? listRuns(dir), scope.client, revision) : null;
}

function writeContext(options: ContextRenderOptions): ContextResult {
  const { snapshot, run, step, profile } = options;
  const text = renderContext(options);
  return {
    path: writeStepContext(snapshot.dir, run.id, step.id, text),
    text,
    maxTokens: contextLimit(profile, options.concise),
    tokensUpperBound: Buffer.byteLength(text, 'utf8'),
    estimatedTokens: estimateTokens(text),
  };
}

export function startRunWithContext(
  snapshot: ProjectSnapshot, pipeline: Pipeline, id?: string, options: ContextOptions = {},
): { run: Run; contexts: ContextResult[] } {
  const client = options.client ?? (existsSync(join(snapshot.root, 'src', 'router', 'routes.ts')) ? snapshot.root : null);
  if (options.repo && !statSync(options.repo, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('В --repo нужен существующий каталог проекта или пакета');
  }
  const scope = {
    client: client ? canonicalClient(client) : null,
    ...(options.repo ? { repo: canonicalClient(options.repo) } : {}),
    focus: [...new Set(options.focus?.map(value => value.trim()).filter(Boolean) ?? [])],
    ...(options.handoff === false ? { handoff: false } : {}),
  };
  const run = createRun(snapshot.dir, pipeline, id, options.artifactRoot);
  saveRunContextScope(snapshot.dir, run.id, scope);
  maintainLocalRuns(snapshot.dir, snapshot.runs);
  if (!options.eagerContexts) return { run, contexts: [] };

  const agents = new Map<string, AgentProfile>();
  for (const profile of snapshot.agents) {
    if (!agents.has(profile.id)) agents.set(profile.id, profile);
  }
  const assignments = pipeline.steps.flatMap(step => {
    const profile = step.type === 'agent' && step.agent !== null ? agents.get(step.agent) : undefined;
    return profile ? [{ step, profile, mode: auditMode(profile, pipeline),
      target: profile.context?.project?.length ? projectTarget(snapshot.root, scope, step.repo) : null }] : [];
  });
  if (!assignments.length) return { run, contexts: [] };

  const documents = prepareDocuments(snapshot, pipeline);
  const audit = assignments.some(({ mode }) => mode)
    ? collectAudit(snapshot.dir, scope, snapshot.runs) : null;
  const findingsByMode = new Map<string | null, ContextFindings>();
  const sectionsByTarget = new Map<string, Set<ProjectContextSection>>();
  for (const { profile, target } of assignments) {
    if (!target) continue;

    const sections = sectionsByTarget.get(target) ?? new Set<ProjectContextSection>();
    for (const section of profile.context?.project ?? []) sections.add(section);
    sectionsByTarget.set(target, sections);
  }
  const projectFacts = new Map([...sectionsByTarget].map(([target, sections]) => [target, readProjectFacts(target, scope.focus, sections)]));
  const contexts = assignments.map(({ step, profile, target, mode }) => {
    let findings = findingsByMode.get(mode);
    if (!findings) {
      findings = prepareFindings(mode ? audit : null, scope.focus, mode === 'qa');
      findingsByMode.set(mode, findings);
    }
    return writeContext({ snapshot, pipeline, run, scope, step, profile, audit: mode ? audit : null,
      expectsTourAudit: mode !== null, documents, findings,
      project: target ? projectFacts.get(target) : undefined });
  });
  return { run, contexts };
}

export function refreshStepContext(
  project: ProjectSnapshot | string, run: Run, stepId: string, concise = false,
): ContextResult | null {
  const snapshot = typeof project === 'string' ? loadProject(project, false) : project;
  const pipeline = snapshot.pipelines.find(candidate => candidate.id === run.pipeline);
  const step = pipeline?.steps.find(candidate => candidate.id === stepId);
  if (!pipeline || !step || step.type !== 'agent') return null;
  const agentId = resolveAgentId(snapshot.agents, run.steps[stepId]?.agent ?? step.agent);
  const profile = snapshot.agents.find(agent => agent.id === agentId);
  if (!profile) return null;

  const scope = readRunContextScope(snapshot.dir, run.id);
  const mode = auditMode(profile, pipeline);
  const audit = mode ? collectAudit(snapshot.dir, scope, typeof project === 'string' ? undefined : snapshot.runs) : null;
  const documents = prepareDocuments(snapshot, pipeline, concise);
  const findings = prepareFindings(audit, scope.focus, mode === 'qa');
  const sections = profile.context?.project ?? [];
  const facts = sections.length ? readProjectFacts(projectTarget(snapshot.root, scope, step.repo), scope.focus,
    new Set(concise ? sections.filter(section => section === 'checks') : sections)) : undefined;
  return writeContext({ snapshot, pipeline, run, scope, step, profile, audit, expectsTourAudit: mode !== null, documents, findings, project: facts, concise });
}
