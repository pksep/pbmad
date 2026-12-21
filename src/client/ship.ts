import type { AgentProfile, Pipeline, Run } from '../shared/types.js';
import { ACTIVITY_KIND_LABELS } from './activities.js';
import { hashOf } from './avatar.js';
import { element, textSpan } from './dom.js';
import { crewBerth, DECK_WIDTH, drawCrewSprite, drawShip, type Berth, type Point } from './ship-art.js';
import { shipHandoffs, type ShipHandoff } from './ship-handoffs.js';
import type { ActivityKind, AgentActivity } from './types.js';

interface CrewMember extends Berth {
  button: HTMLButtonElement;
  name: HTMLElement;
  signal: HTMLElement;
}

interface ShipState {
  projectId: string | null;
  pipeline: Pipeline | null;
  run: Run | null;
  agents: AgentProfile[];
  activities: ReadonlyMap<string, AgentActivity>;
  visible: boolean;
}

const ACTIVITY_KEYS: ActivityKind[] = ['work', 'wait', 'rest'];
const ACTIVITY_LEGEND: Record<ActivityKind, string> = { work: 'Работают', wait: 'Ждут', rest: 'Отдыхают' };
const ACTIVITY_SIGN: Record<ActivityKind, string> = { work: '✦', wait: '···', rest: '–' };
const REST_SIGNS: Readonly<Record<string, string>> = { 'спит': 'zZ', 'пьёт кофе': '☕︎' };

function handoffRoute(from: Berth, to: Berth): { duration: number; frames: Keyframe[] } {
  const approach = to.y + Math.sign(to.route[0]![1] - to.y) * 21;
  const points: Point[] = [[from.x, from.y], ...from.route, ...to.route.slice().reverse(), [to.x, approach]];
  let distance = 0;
  const waypoints = points.map(([x, y], i) => {
    const [prevX, prevY] = points[Math.max(i - 1, 0)]!;
    distance += Math.hypot(x - prevX, y - prevY);
    return {
      translate: `${(x - from.x) / DECK_WIDTH * 100}cqw ${(y - from.y) / DECK_WIDTH * 100}cqw`,
      distance,
    };
  });
  const outward = waypoints.map(({ translate, distance: traveled }) => ({ translate, offset: traveled / distance * 0.44 }));
  const homeward = outward.slice().reverse().map(({ translate, offset }) => ({ translate, offset: 1 - offset }));

  return { duration: Math.min(5600, Math.max(2400, 1300 + distance * 10)), frames: [...outward, ...homeward] };
}

export class Ship {
  private readonly stage = element('div', 'ship-stage');
  private readonly scenery = element('canvas', 'ship-scenery');
  private readonly roster = element('div', 'ship-roster');
  private readonly empty = textSpan('ship-empty', 'На борту пока никого нет');
  private readonly log = element('div', 'ship-log__message');
  private readonly counts = new Map<ActivityKind, HTMLElement>();
  private readonly crew = new Map<string, CrewMember>();
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private scope = '';
  private runId: string | undefined;
  private rosterKey = '';
  private seen = new Set<string>();
  private queue: ShipHandoff[] = [];
  private motion: Animation | null = null;
  private activeHandoff: ShipHandoff | null = null;
  private latestHandoff: ShipHandoff | undefined;
  private agentsById = new Map<string, AgentProfile>();

  constructor(container: HTMLElement, private readonly openAgent: (file: string) => void) {
    const viewport = element('div', 'ship-viewport');
    const status = element('div', 'ship-status');
    const legend = element('ul', 'ship-legend');
    const log = element('div', 'ship-log');

    this.scenery.setAttribute('aria-hidden', 'true');
    this.roster.setAttribute('role', 'group');
    this.roster.setAttribute('aria-label', 'Экипаж');
    this.stage.append(this.scenery, this.roster, this.empty);
    viewport.append(this.stage);

    for (const kind of ACTIVITY_KEYS) {
      const item = element('li', 'ship-legend__item');
      const count = textSpan('ship-legend__count', '0');
      item.append(element('i', `ship-legend__dot ship-legend__dot--${kind}`), textSpan('', ACTIVITY_LEGEND[kind]), count);
      this.counts.set(kind, count);
      legend.append(item);
    }

    this.log.setAttribute('role', 'status');
    log.append(textSpan('ship-log__label', 'Судовой журнал'), this.log);
    status.append(legend, log);
    container.append(viewport, status);
    this.reducedMotion.addEventListener('change', () => {
      if (this.reducedMotion.matches) {
        this.stopMotion();
        this.renderLog();
      }
    });
  }

  render({ projectId, pipeline, run, agents, activities, visible }: ShipState): void {
    const scope = JSON.stringify([projectId, pipeline?.id]);
    const samePipeline = scope === this.scope;
    const sameRun = samePipeline && run?.id === this.runId;
    const rosterKey = JSON.stringify([projectId, agents.map(agent => agent.id)]);

    if (!sameRun || !visible || run?.control !== 'active' || this.rosterKey !== rosterKey) {
      this.stopMotion();
    }
    if (!sameRun) this.seen.clear();

    this.scope = scope;
    this.runId = run?.id;
    this.agentsById = new Map(agents.map(agent => [agent.id, agent]));
    if (this.rosterKey !== rosterKey) {
      this.rosterKey = rosterKey;
      this.placeCrew(agents);
    }

    const counts = { work: 0, wait: 0, rest: 0 };
    for (const agent of agents) {
      const member = this.crew.get(agent.id)!;
      const activity = activities.get(agent.id) ?? { kind: 'rest', text: 'отдыхает' };
      member.button.dataset.activity = activity.kind;
      member.button.title = `${agent.name} · ${agent.role}\n${ACTIVITY_KIND_LABELS[activity.kind]} · ${activity.text}`;
      member.button.setAttribute('aria-label', `${agent.name}, ${activity.text}. Открыть профиль`);
      member.name.textContent = agent.name;
      member.signal.textContent = REST_SIGNS[activity.text] ?? ACTIVITY_SIGN[activity.kind];
      counts[activity.kind] += 1;
    }
    for (const kind of ACTIVITY_KEYS) this.counts.get(kind)!.textContent = String(counts[kind]);

    const handoffs = pipeline && run ? shipHandoffs(pipeline, run).filter(
      handoff => this.crew.has(handoff.from) && this.crew.has(handoff.to),
    ) : [];
    this.latestHandoff = handoffs.at(-1);
    for (const handoff of handoffs) {
      if (samePipeline && visible && run?.control === 'active' && !this.reducedMotion.matches && !this.seen.has(handoff.key)) {
        this.queue.push(handoff);
      }
      this.seen.add(handoff.key);
    }
    this.playNext();
    this.renderLog();
  }

  private placeCrew(agents: AgentProfile[]): void {
    drawShip(this.scenery, agents.length);
    this.stage.style.aspectRatio = `${DECK_WIDTH} / ${this.scenery.height}`;
    this.crew.clear();
    this.empty.hidden = agents.length > 0;
    this.roster.replaceChildren();

    for (const [index, agent] of agents.entries()) {
      const berth = crewBerth(index);
      const button = element('button', 'crew-agent');
      const sprite = element('span', 'crew-agent__sprite');
      const sheet = element('canvas');
      const name = textSpan('crew-agent__name', agent.name);
      const signal = element('span', 'crew-agent__signal');
      const message = element('span', 'crew-agent__message');

      button.type = 'button';
      button.dataset.agent = agent.id;
      button.style.left = `${berth.x / DECK_WIDTH * 100}%`;
      button.style.top = `${berth.y / this.scenery.height * 100}%`;
      button.style.setProperty('--crew-delay', `-${index * 173}ms`);
      button.addEventListener('click', () => {
        const profile = this.agentsById.get(agent.id);
        if (profile) this.openAgent(profile.file);
      });
      sprite.setAttribute('aria-hidden', 'true');
      signal.setAttribute('aria-hidden', 'true');
      message.setAttribute('aria-hidden', 'true');
      drawCrewSprite(sheet, hashOf(agent.id), hashOf(`${agent.id}#hat`));
      sprite.append(sheet);
      button.append(sprite, signal, message, name);
      this.roster.append(button);
      this.crew.set(agent.id, { button, name, signal, ...berth });
    }
  }

  private renderLog(): void {
    const handoff = this.activeHandoff ?? this.latestHandoff;
    const text = handoff
      ? `${this.activeHandoff ? 'Передача' : 'Последняя передача'} · ${this.agentsById.get(handoff.from)?.name} → ${this.agentsById.get(handoff.to)?.name}`
      : 'Передачи между агентами пока не было';
    if (this.log.textContent !== text) this.log.textContent = text;
    this.log.title = handoff ? `${handoff.upstream} → ${handoff.downstream}` : '';
  }

  private stopMotion(): void {
    this.motion?.cancel();
    this.queue = [];
    this.clearHandoff();
  }

  private clearHandoff(): void {
    if (this.activeHandoff) {
      this.crew.get(this.activeHandoff.from)?.button.removeAttribute('data-walking');
      this.crew.get(this.activeHandoff.to)?.button.removeAttribute('data-receiving');
    }
    this.motion = null;
    this.activeHandoff = null;
  }

  private playNext(): void {
    if (this.motion) return;
    const handoff = this.queue.shift();
    if (!handoff) return;

    const from = this.crew.get(handoff.from)!;
    const to = this.crew.get(handoff.to)!;
    const { frames, duration } = handoffRoute(from, to);

    this.activeHandoff = handoff;
    this.stage.style.setProperty('--handoff-duration', `${duration}ms`);
    from.button.dataset.walking = 'true';
    to.button.dataset.receiving = 'true';
    const motion = from.button.animate(frames, { duration });
    this.motion = motion;

    void motion.finished.then(() => {
      if (this.motion !== motion) return;
      this.clearHandoff();
      this.playNext();
      this.renderLog();
    }, () => {
      // Switching pipelines and pausing cancel the animation.
    });
  }
}
