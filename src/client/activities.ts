import type { AgentProfile, Pipeline, PipelineStep, Run } from '../shared/types.js';
import { hashOf } from './avatar.js';

export type ActivityKind = 'rest' | 'work' | 'wait';

export interface AgentActivity {
  kind: ActivityKind;
  text: string;
}

export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  work: 'Работает',
  wait: 'Ждёт',
  rest: 'Отдыхает',
};

const ACTIVITY_RULES: ReadonlyArray<{ pattern: RegExp; text: string }> = [
  { pattern: /review|ревью/i, text: 'перепроверяет диф' },
  { pattern: /test|check|проверк|тест/i, text: 'гоняет проверки' },
  { pattern: /measure|замер/i, text: 'снимает замеры' },
  { pattern: /optim|оптимиз/i, text: 'оптимизирует' },
  { pattern: /analy|audit|разбор|анализ/i, text: 'анализирует' },
  { pattern: /plan|план|архитект/i, text: 'изучает требования' },
  { pattern: /doc|документ/i, text: 'пишет документацию' },
  { pattern: /publish|release|релиз|публик/i, text: 'выпускает версию' },
  { pattern: /(^|\s)pr(\s|$)|оформ/i, text: 'оформляет PR' },
  { pattern: /branch|ветк/i, text: 'готовит ветку' },
  { pattern: /integrat|подключ/i, text: 'подключает в клиент' },
  { pattern: /inventory|инвентар/i, text: 'инвентаризирует' },
  { pattern: /show|демо|показ/i, text: 'показывает результат' },
  { pattern: /implement|build|code|реализ|сборк/i, text: 'пишет код' },
];

const IDLE_ACTIVITIES: readonly string[] = ['отдыхает', 'пьёт кофе', 'спит'];

export function stepActivity(step: PipelineStep): string {
  const haystack = `${step.id} ${step.name} ${step.skills.join(' ')}`;

  for (const rule of ACTIVITY_RULES) {
    if (rule.pattern.test(haystack)) {
      return rule.text;
    }
  }

  return 'работает';
}

export function agentActivity(agent: AgentProfile, pipeline: Pipeline | null, run: Run | null): AgentActivity {
  if (pipeline === null || run === null || run.control === 'cancelled') {
    return { kind: 'rest', text: idleActivity(agent) };
  }

  let busy: PipelineStep | null = null;
  let waiting = false;

  for (const step of pipeline.steps) {
    const stepState = run.steps[step.id];

    if (stepState === undefined || (stepState.agent ?? step.agent) !== agent.id) {
      continue;
    }

    if (stepState.status === 'in_progress') {
      busy = step;
    } else if (stepState.status === 'waiting') {
      waiting = true;
    }
  }

  if (busy !== null) {
    return run.control === 'paused'
      ? { kind: 'wait', text: 'на паузе' }
      : { kind: 'work', text: stepActivity(busy) };
  }

  if (waiting) {
    return { kind: 'wait', text: 'ждёт подтверждения' };
  }

  return { kind: 'rest', text: idleActivity(agent) };
}

function idleActivity(agent: AgentProfile): string {
  return IDLE_ACTIVITIES[hashOf(`${agent.id}#idle`) % IDLE_ACTIVITIES.length] ?? 'отдыхает';
}
