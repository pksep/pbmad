import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';

import { parseDocument, stepSections } from './frontmatter.js';
import { listRuns } from './runs.js';
import { asBoolean, asRecordArray, asString, asStringArray } from './values.js';
import { isRecord } from '../shared/guards.js';
import { PORTRAIT_KEYS, isImageAvatar } from '../shared/portraits.js';
import type {
  AgentContextSettings,
  AgentProfile,
  ModelTier,
  Pipeline,
  PipelineStep,
  Problem,
  ProjectContextSection,
  ProjectSnapshot,
  RuleDoc,
  Run,
} from '../shared/types.js';

export const CONFIG_DIR = '.pbmad';
export const DEFAULT_CONTEXT_TOKENS = 2000;

const MODEL_TIERS: readonly ModelTier[] = ['strong', 'balanced', 'cheap'];
const PROJECT_CONTEXT_SECTIONS = new Set<ProjectContextSection>(['sources', 'package', 'checks', 'docs', 'git']);
const LEGACY_TOUR_AGENT = 'erp-tour-auditor';

export function findProjectDir(startDir: string): string | null {
  let current = resolve(startDir);

  for (;;) {
    const candidate = join(current, CONFIG_DIR);

    if (existsSync(candidate) && statSync(candidate).isDirectory()) {
      return candidate;
    }

    const parent = dirname(current);

    if (parent === current) {
      return null;
    }

    current = parent;
  }
}

export function loadProject(dir: string, includeRuns = true): ProjectSnapshot {
  const problems: Problem[] = [];
  const project = readProjectFile(dir, problems);
  const rules = loadRules(dir);
  const agents = loadAgents(dir, problems);
  const replacement = resolveAgentId(agents, LEGACY_TOUR_AGENT);
  const pipelines = loadPipelines(dir, agents, rules, problems, replacement);
  const runs = includeRuns ? listRuns(dir) : [];

  return {
    name: project.name,
    root: resolve(dir, '..'),
    dir: resolve(dir),
    repos: project.repos,
    rules,
    agents,
    pipelines,
    runs: replacement === LEGACY_TOUR_AGENT ? runs : runs.map(run => resolveRunAgents(run, replacement)),
    problems,
  };
}

export function resolveAgentId(agents: AgentProfile[], id: string | null): string | null {
  if (id !== LEGACY_TOUR_AGENT || agents.some(agent => agent.id === id)) return id;
  return agents.some(agent => agent.id === 'docs' && agent.skills.includes('erp-tour')) ? 'docs' : id;
}

function resolveRunAgents(run: Run, replacement: string | null): Run {
  for (const step of Object.values(run.steps)) {
    if (step.agent === LEGACY_TOUR_AGENT) step.agent = replacement;
  }
  return run;
}

export function toRelativePath(dir: string, file: string): string {
  return relative(dir, file).split(sep).join('/');
}

export function projectName(dir: string): string {
  return readProjectFile(dir, []).name;
}

function readProjectFile(dir: string, problems: Problem[]): { name: string; repos: string[] } {
  const file = join(dir, 'project.json');
  const fallback = { name: basename(resolve(dir, '..')), repos: [] as string[] };

  if (!existsSync(file)) {
    return fallback;
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));

    if (!isRecord(parsed)) {
      problems.push({ level: 'error', file: 'project.json', message: 'ожидался JSON-объект' });

      return fallback;
    }

    return { name: asString(parsed.name) ?? fallback.name, repos: asStringArray(parsed.repos) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    problems.push({ level: 'error', file: 'project.json', message: `не удалось прочитать: ${message}` });

    return fallback;
  }
}

function loadRules(dir: string): RuleDoc[] {
  return listFiles(join(dir, 'rules'), '.md').map((file) => {
    const document = parseDocument(readFileSync(file, 'utf8'));

    return {
      id: fileId(file),
      title: asString(document.frontmatter.title) ?? firstHeading(document.body) ?? fileId(file),
      scope: asString(document.frontmatter.scope) ?? 'project',
      file: toRelativePath(dir, file),
    };
  });
}

function loadAgents(dir: string, problems: Problem[]): AgentProfile[] {
  const agents: AgentProfile[] = [];
  const seen = new Set<string>();

  for (const file of listFiles(join(dir, 'agents'), '.md')) {
    const document = parseDocument(readFileSync(file, 'utf8'));
    const frontmatter = document.frontmatter;
    const id = asString(frontmatter.id) ?? fileId(file);
    const model = asString(frontmatter.model);
    const relativePath = toRelativePath(dir, file);

    if (document.error !== null) {
      problems.push({ level: 'error', file: relativePath, message: document.error });
    }

    if (seen.has(id)) {
      problems.push({ level: 'error', file: relativePath, message: `дубликат агента "${id}"` });
    }

    seen.add(id);

    const avatar = asString(frontmatter.avatar);

    if (avatar !== null) {
      if (isImageAvatar(avatar)) {
        if (avatarFile(dir, avatar) === null) {
          problems.push({ level: 'warning', file: relativePath, message: `файл аватара не найден: agents/${avatar}` });
        }
      } else if (!PORTRAIT_KEYS.includes(avatar)) {
        problems.push({ level: 'warning', file: relativePath, message: `неизвестный аватар "${avatar}"` });
      }
    }

    agents.push({
      id,
      name: asString(frontmatter.name) ?? id,
      role: asString(frontmatter.role) ?? '',
      model: MODEL_TIERS.includes(model as ModelTier) ? (model as ModelTier) : 'balanced',
      avatar,
      skills: asStringArray(frontmatter.skills),
      file: relativePath,
      context: parseAgentContext(frontmatter.context, relativePath, problems),
    });
  }

  return agents;
}

function parseAgentContext(value: unknown, file: string, problems: Problem[]): AgentContextSettings | undefined {
  if (value === undefined) return undefined;

  const maxTokens = isRecord(value) ? value.maxTokens ?? DEFAULT_CONTEXT_TOKENS : null;
  const tourAudit = isRecord(value) ? value.tourAudit ?? null : null;
  const project = isRecord(value) ? value.project : undefined;
  if (typeof maxTokens !== 'number' || !Number.isSafeInteger(maxTokens) || maxTokens < 1
    || (tourAudit !== null && tourAudit !== 'findings' && tourAudit !== 'qa')
    || (project !== undefined && (!Array.isArray(project) || !project.every(section => PROJECT_CONTEXT_SECTIONS.has(section))))) {
    problems.push({
      level: 'error', file,
      message: 'context ожидает положительное целое maxTokens, tourAudit: findings или qa и project: [sources, package, checks, docs, git]',
    });
    return undefined;
  }

  return { maxTokens, tourAudit, ...(project ? { project: [...new Set(project as ProjectContextSection[])] } : {}) };
}

function loadPipelines(
  dir: string,
  agents: AgentProfile[],
  rules: RuleDoc[],
  problems: Problem[],
  tourAgent: string | null,
): Pipeline[] {
  const agentIds = new Set(agents.map((agent) => agent.id));
  const ruleIds = new Set(rules.map((rule) => rule.id));
  const pipelines: Pipeline[] = [];
  const seen = new Set<string>();

  for (const file of listFiles(join(dir, 'pipelines'), '.md')) {
    const raw = readFileSync(file, 'utf8');
    const document = parseDocument(raw);
    const frontmatter = document.frontmatter;
    const relativePath = toRelativePath(dir, file);
    const id = asString(frontmatter.id) ?? fileId(file);

    if (document.error !== null) {
      problems.push({ level: 'error', file: relativePath, message: document.error });
    }

    if (seen.has(id)) {
      problems.push({ level: 'error', file: relativePath, message: `дубликат пайплайна "${id}"` });
    }

    seen.add(id);

    const pipeline: Pipeline = {
      id,
      name: asString(frontmatter.name) ?? id,
      description: asString(frontmatter.description) ?? '',
      when: asString(frontmatter.when) ?? '',
      rules: asStringArray(frontmatter.rules),
      steps: parseSteps(frontmatter.steps, relativePath, problems),
      file: relativePath,
    };

    for (const step of pipeline.steps) {
      if (step.agent === LEGACY_TOUR_AGENT) step.agent = tourAgent;
    }
    validatePipeline(pipeline, document.body, agentIds, ruleIds, problems);
    pipelines.push(pipeline);
  }

  return pipelines;
}

function parseSteps(value: unknown, file: string, problems: Problem[]): PipelineStep[] {
  const steps: PipelineStep[] = [];

  for (const item of asRecordArray(value)) {
    const step = parseStep(item);

    if (step === null) {
      problems.push({ level: 'error', file, message: 'у шага пайплайна отсутствует id' });

      continue;
    }

    steps.push(step);
  }

  return steps;
}

function parseStep(value: Record<string, unknown>): PipelineStep | null {
  const id = asString(value.id);

  if (id === null) {
    return null;
  }

  const type = asString(value.type) === 'gate' ? 'gate' : 'agent';

  return {
    id,
    name: asString(value.name) ?? id,
    type,
    blocking: type === 'gate' && asBoolean(value.blocking) !== false,
    agent: asString(value.agent),
    needs: asStringArray(value.needs),
    skills: asStringArray(value.skills),
    matrix: asStringArray(value.matrix),
    repo: asString(value.repo),
    description: asString(value.description) ?? '',
  };
}

function validatePipeline(
  pipeline: Pipeline,
  body: string,
  agentIds: Set<string>,
  ruleIds: Set<string>,
  problems: Problem[],
): void {
  const report = (level: Problem['level'], message: string): void => {
    problems.push({ level, file: pipeline.file, message: `${pipeline.id}: ${message}` });
  };

  const ids = new Set<string>();
  const sections = stepSections(body);

  for (const step of pipeline.steps) {
    if (ids.has(step.id)) {
      report('error', `дубликат шага "${step.id}"`);
    }

    ids.add(step.id);
  }

  for (const step of pipeline.steps) {
    for (const need of step.needs) {
      if (need === step.id) {
        report('error', `шаг "${step.id}" зависит сам от себя`);
      } else if (!ids.has(need)) {
        report('error', `шаг "${step.id}" зависит от неизвестного шага "${need}"`);
      }
    }

    if (step.type === 'agent') {
      if (step.agent === null) {
        report('error', `у шага "${step.id}" не указан агент`);
      } else if (!agentIds.has(step.agent)) {
        report('error', `шаг "${step.id}" ссылается на неизвестного агента "${step.agent}"`);
      }
    } else if (step.agent !== null) {
      report('warning', `у гейта "${step.id}" указан агент — он не используется`);
    }

    if (!sections.has(step.id)) {
      report('warning', `у шага "${step.id}" нет секции с инструкциями (## ${step.id})`);
    }
  }

  const cycle = findCycle(pipeline.steps);

  if (cycle !== null) {
    report('error', `цикл зависимостей: ${cycle.join(' → ')}`);
  }

  for (const rule of pipeline.rules) {
    if (!ruleIds.has(rule)) {
      report('warning', `неизвестное правило "${rule}"`);
    }
  }
}

function findCycle(steps: PipelineStep[]): string[] | null {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];

  const visit = (id: string): string[] | null => {
    const current = state.get(id);

    if (current === 'done') {
      return null;
    }

    if (current === 'visiting') {
      return [...stack.slice(stack.indexOf(id)), id];
    }

    state.set(id, 'visiting');
    stack.push(id);

    for (const need of byId.get(id)?.needs ?? []) {
      if (!byId.has(need)) {
        continue;
      }

      const cycle = visit(need);

      if (cycle !== null) {
        return cycle;
      }
    }

    stack.pop();
    state.set(id, 'done');

    return null;
  };

  for (const step of steps) {
    const cycle = visit(step.id);

    if (cycle !== null) {
      return cycle;
    }
  }

  return null;
}

function firstHeading(body: string): string | null {
  const match = /^#\s+(.+?)\s*$/m.exec(body);

  return match?.[1] ?? null;
}

function fileId(file: string): string {
  return basename(file, extname(file));
}

function avatarFile(dir: string, avatar: string): string | null {
  const agentsDir = resolve(dir, 'agents');
  const file = resolve(agentsDir, avatar);

  return file.startsWith(agentsDir + sep) && existsSync(file) ? file : null;
}

function listFiles(dir: string, extension: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }

  const result: string[] = [];

  const walk = (current: string): void => {
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.name.startsWith('.')) {
        continue;
      }

      const full = join(current, entry.name);

      if (entry.isDirectory()) {
        walk(full);

        continue;
      }

      if (entry.isFile() && extname(entry.name).toLowerCase() === extension) {
        result.push(full);
      }
    }
  };

  walk(dir);

  return result;
}
