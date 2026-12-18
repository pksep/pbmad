import type { AgentProfile, Pipeline, PipelineStep, Run } from '../shared/types.js';
import { hashOf } from './avatar.js';

const ACTIVITY_RULES: ReadonlyArray<{ pattern: RegExp; text: string }> = [
  { pattern: /review|ревью/i, text: 'перепроверяет' },
  { pattern: /test|check|проверк|тест/i, text: 'проверяет' },
  { pattern: /analy|audit|разбор|анализ|замер/i, text: 'анализирует' },
  { pattern: /plan|план|архитект/i, text: 'изучает' },
  { pattern: /doc|документ/i, text: 'пишет' },
  { pattern: /publish|release|релиз|публик/i, text: 'выпускает' },
  { pattern: /(^|\s)pr(\s|$)|оформ/i, text: 'оформляет' },
  { pattern: /branch|ветк/i, text: 'готовит ветку' },
  { pattern: /integrat|подключ/i, text: 'подключает' },
  { pattern: /inventory|инвентар/i, text: 'инвентаризирует' },
  { pattern: /show|демо|показ/i, text: 'показывает' },
  { pattern: /implement|build|code|реализ|сборк|оптимиз/i, text: 'работает' },
];

const IDLE_ACTIVITIES: readonly string[] = ['отдыхает', 'пьёт кофе', 'спит', 'размышляет'];

export function stepActivity(step: PipelineStep): string {
  const haystack = `${step.id} ${step.name} ${step.skills.join(' ')}`;

  for (const rule of ACTIVITY_RULES) {
    if (rule.pattern.test(haystack)) {
      return rule.text;
    }
  }

  return 'работает';
}

export function agentActivity(agent: AgentProfile, pipeline: Pipeline | null, run: Run | null): string {
  if (pipeline === null || run === null) {
    return idleActivity(agent);
  }

  if (run.control === 'cancelled') {
    return 'свернул работу';
  }

  let busy: PipelineStep | null = null;
  let waiting = false;
  let failed = false;

  for (const step of pipeline.steps) {
    const stepState = run.steps[step.id];

    if (stepState === undefined || (stepState.agent ?? step.agent) !== agent.id) {
      continue;
    }

    if (stepState.status === 'in_progress') {
      busy = step;
    } else if (stepState.status === 'waiting') {
      waiting = true;
    } else if (stepState.status === 'failure') {
      failed = true;
    }
  }

  if (busy !== null) {
    return run.control === 'paused' ? 'на паузе' : stepActivity(busy);
  }

  if (waiting) {
    return 'ждёт подтверждения';
  }

  if (failed) {
    return 'разбирает ошибку';
  }

  return run.control === 'paused' ? 'на паузе' : idleActivity(agent);
}

function idleActivity(agent: AgentProfile): string {
  return IDLE_ACTIVITIES[hashOf(`${agent.id}#idle`) % IDLE_ACTIVITIES.length] ?? 'отдыхает';
}
