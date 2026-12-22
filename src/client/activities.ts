import type { ActivityKind, AgentActivity } from './types.js';
import type { AgentProfile, Pipeline, PipelineStep, Run } from '../shared/types.js';
import { hashOf } from './avatar.js';
import { pendingClarification } from '../shared/run-state.js';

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
  { pattern: /\bpr\b|pull request/i, text: 'оформляет PR' },
  { pattern: /publish|release|релиз|публик/i, text: 'выпускает версию' },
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

export function agentActivities(agents: AgentProfile[], pipeline: Pipeline | null, run: Run | null): Map<string, AgentActivity> {
  const active = new Map<string, AgentActivity>();
  const busy = new Set<string>();
  if (pipeline && run && run.control !== 'cancelled') {
    for (const step of pipeline.steps) {
      const state = run.steps[step.id];
      const agent = state?.agent ?? step.agent;
      if (step.type !== 'agent' || !state || agent === null) continue;

      if (state.status === 'in_progress') {
        busy.add(agent);
        active.set(agent, run.control === 'paused' ? { kind: 'wait', text: 'на паузе', atDesk: true }
          : { kind: 'work', text: stepActivity(step), atDesk: true });
      } else if (state.status === 'waiting' && !busy.has(agent)) {
        active.set(agent, { kind: 'wait', text: 'ждёт подтверждения', atDesk: true });
      } else if (state.status === 'queued' && !active.has(agent)) {
        active.set(agent, { kind: 'wait', text: 'ждёт своей очереди', atDesk: false });
      }
    }
    for (const step of pipeline.steps) {
      const state = run.steps[step.id];
      const agent = state?.agent ?? step.agent;
      if (step.type === 'agent' && agent !== null && pendingClarification(state)) {
        active.set(agent, { kind: 'wait', text: 'ждёт ответов', atDesk: true });
      }
    }
  }

  return new Map(agents.map(agent => [agent.id, active.get(agent.id) ?? { kind: 'rest', text: idleActivity(agent), atDesk: false }]));
}

function idleActivity(agent: AgentProfile): string {
  return IDLE_ACTIVITIES[hashOf(`${agent.id}#idle`) % IDLE_ACTIVITIES.length] ?? 'отдыхает';
}
