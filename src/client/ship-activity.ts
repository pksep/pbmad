import { pendingClarification, TERMINAL_STATUSES } from '../shared/run-state.js';
import type { AgentProfile, Pipeline, Run, RunStepState, StepMessage } from '../shared/types.js';
import { stepActivity } from './activities.js';
import { element, formatDateTime, textSpan } from './dom.js';
import { STATUS_LABELS } from './icons.js';

interface FeedEntry {
  at: string;
  title: string;
  text: string;
  meta: string;
  speech?: StepMessage;
}

interface CrewCaption {
  text: string;
  kind: 'action' | 'speech';
}

function stepEvents(state: RunStepState, meta: string): FeedEntry[] {
  const entries: FeedEntry[] = [];
  if (state.startedAt) {
    entries.push({ at: state.startedAt, title: 'Этап начат', meta, text: '' });
  }
  if (state.finishedAt && TERMINAL_STATUSES.includes(state.status)) {
    entries.push({
      at: state.finishedAt, title: `Этап завершён · ${STATUS_LABELS[state.status]}`,
      meta, text: state.result?.summary ?? '',
    });
  }
  return entries;
}

export class ShipActivity {
  readonly root = element('aside', 'ship-activity');
  private readonly steps = element('ul', 'ship-activity__steps');
  private readonly messages = element('ol', 'ship-activity__messages');
  private readonly noSteps = textSpan('ship-activity__empty', 'Сейчас нет активных этапов');
  private readonly noMessages = textSpan('ship-activity__empty', 'События появятся с началом первого этапа');
  private stepsKey = '';
  private messagesKey = '';

  constructor() {
    const stepsTitle = element('h2');
    const messagesTitle = element('h2');
    stepsTitle.textContent = 'Текущие этапы';
    messagesTitle.textContent = 'Реплики и события';
    this.root.setAttribute('aria-label', 'Активность экипажа');
    this.steps.setAttribute('aria-label', 'Текущие этапы');
    this.messages.setAttribute('aria-label', 'Реплики и события');
    this.root.append(stepsTitle, this.steps, this.noSteps, messagesTitle, this.messages, this.noMessages);
  }

  render(pipeline: Pipeline | null, run: Run | null, agents: ReadonlyMap<string, AgentProfile>): Map<string, CrewCaption> {
    const steps = [];
    const messages: FeedEntry[] = [];
    const captions = new Map<string, CrewCaption>();
    for (const step of pipeline?.steps ?? []) {
      const state = run?.steps[step.id];
      if (!state) continue;

      const agent = state.agent ?? step.agent;
      const nameOfAgent = agents.get(agent ?? '')?.name ?? agent ?? 'Пользователь';
      const current = run?.control !== 'cancelled' && (state.status === 'in_progress' || state.status === 'waiting');
      const waiting = pendingClarification(state);
      if (current) {
        const label = waiting ? 'Нужен ответ' : run?.control === 'paused' ? 'На паузе'
          : state.status === 'waiting' ? 'Ждёт подтверждения' : 'В работе';
        steps.push({ name: step.name, nameOfAgent, label });
        if (agent !== null && label === 'В работе') {
          const action = stepActivity(step);
          const text = action === 'работает' ? step.name : action.charAt(0).toUpperCase() + action.slice(1);
          captions.set(agent, { text, kind: 'action' });
        }
      }

      for (const message of state.messages ?? []) {
        messages.push({
          at: message.at,
          title: agents.get(message.agent)?.name ?? message.agent,
          text: message.text,
          meta: step.name,
          speech: current && run?.control === 'active' && !waiting && message.agent === agent ? message : undefined,
        });
      }
      messages.push(...stepEvents(state, `${step.name} · ${nameOfAgent}`));
    }

    messages.sort((a, b) => b.at.localeCompare(a.at));
    for (const { speech } of messages) {
      if (speech && captions.get(speech.agent)?.kind !== 'speech') {
        captions.set(speech.agent, { text: speech.text, kind: 'speech' });
      }
    }
    const latest = messages.slice(0, 20);
    const stepsKey = JSON.stringify(steps);
    const messagesKey = JSON.stringify(latest);
    if (this.stepsKey !== stepsKey) {
      this.stepsKey = stepsKey;
      this.noSteps.hidden = steps.length > 0;
      this.steps.replaceChildren(...steps.map(step => {
        const item = element('li', 'ship-activity__step');
        const title = element('strong');
        title.textContent = step.name;
        const label = textSpan('ship-activity__state', step.label);
        label.classList.toggle('is-working', step.label === 'В работе');
        item.append(label, title, textSpan('ship-activity__meta', step.nameOfAgent));
        return item;
      }));
    }
    if (this.messagesKey !== messagesKey) {
      this.messagesKey = messagesKey;
      this.noMessages.hidden = latest.length > 0;
      this.messages.replaceChildren(...latest.map(({ at, title, text, meta }) => {
        const item = element('li', 'ship-activity__message');
        const heading = element('strong');
        heading.textContent = title;
        const time = element('time');
        time.dateTime = at;
        time.textContent = formatDateTime(at);
        item.append(heading, time);
        if (text) {
          const body = element('p');
          body.textContent = text;
          item.append(body);
        }
        item.append(textSpan('ship-activity__meta', meta));
        return item;
      }));
    }
    return captions;
  }
}
