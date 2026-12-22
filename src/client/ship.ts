import { MAX_ANSWER_LENGTH, pendingClarification } from '../shared/run-state.js';
import type { AgentProfile, Pipeline, Run, StepClarification } from '../shared/types.js';
import { ACTIVITY_KIND_LABELS } from './activities.js';
import { hashOf } from './avatar.js';
import { element, textSpan } from './dom.js';
import { DECK_WIDTH, drawCrewSprite, drawShip, type Berth, type Point } from './ship-art.js';
import { ShipActivity } from './ship-activity.js';
import { shipHandoffs, type ShipHandoff } from './ship-handoffs.js';
import type { ActivityKind, AgentActivity } from './types.js';

interface CrewMember {
  position: HTMLElement;
  button: HTMLButtonElement;
  name: HTMLElement;
  signal: HTMLElement;
  questions: HTMLButtonElement;
  speech: HTMLElement;
  work: Berth;
  rest: Berth;
  berth: Berth | null;
  destination: Berth | null;
  walk: Animation | null;
}

interface QuestionTarget {
  projectId: string;
  runId: string;
  stepId: string;
  stepName: string;
  agent: AgentProfile;
  clarification: StepClarification;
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

function walkRoute(from: Berth, to: Berth, handoff = false): { duration: number; frames: Keyframe[] } {
  const points: Point[] = [[from.x, from.y], ...from.route, ...to.route.slice().reverse()];
  if (!handoff) points.push([to.x, to.y]);

  let distance = 0;
  const waypoints = points.map(([x, y], i) => {
    const [prevX, prevY] = points[Math.max(i - 1, 0)]!;
    distance += Math.hypot(x - prevX, y - prevY);
    return {
      translate: `${(x - from.x) / DECK_WIDTH * 100}cqw ${(y - from.y) / DECK_WIDTH * 100}cqw`,
      distance,
    };
  });
  const outward = waypoints.map(({ translate, distance: traveled }) => ({
    translate, offset: traveled / distance * (handoff ? 0.44 : 1),
  }));
  if (!handoff) return { duration: Math.min(1750, Math.max(650, distance * 5)), frames: outward };

  const homeward = outward.slice().reverse().map(({ translate, offset }) => ({ translate, offset: 1 - offset }));
  return { duration: Math.min(5600, Math.max(2400, 1300 + distance * 10)), frames: [...outward, ...homeward] };
}

export class Ship {
  private readonly viewport = element('div', 'ship-viewport');
  private readonly stage = element('div', 'ship-stage');
  private readonly scenery = element('canvas', 'ship-scenery');
  private readonly roster = element('div', 'ship-roster');
  private readonly loungeSign = textSpan('ship-room-sign ship-room-sign--lounge', 'Комната отдыха');
  private readonly workSign = textSpan('ship-room-sign', 'Рабочие места');
  private readonly empty = textSpan('ship-empty', 'На борту пока никого нет');
  private readonly log = element('div', 'ship-log__message');
  private readonly counts = new Map<ActivityKind, HTMLElement>();
  private readonly crew = new Map<string, CrewMember>();
  private readonly questionsDialog = element('dialog', 'ship-questions');
  private readonly questionStatus = element('span', 'ship-question-status');
  private readonly activityPanel = new ShipActivity();
  private readonly pendingQuestions = new Map<string, QuestionTarget[]>();
  private openQuestionsId: string | undefined;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private scope = '';
  private runId: string | undefined;
  private rosterKey = '';
  private visible = false;
  private seen = new Set<string>();
  private queue: ShipHandoff[] = [];
  private motion: Animation | null = null;
  private activeHandoff: ShipHandoff | null = null;
  private latestHandoff: ShipHandoff | undefined;
  private agentsById = new Map<string, AgentProfile>();

  constructor(
    private readonly container: HTMLElement,
    private readonly openAgent: (file: string) => void,
    private readonly submitAnswers: (target: QuestionTarget, answers: string[]) => Promise<void>,
  ) {
    const status = element('div', 'ship-status');
    const layout = element('div', 'ship-layout');
    const deck = element('div', 'ship-layout__deck');
    const legend = element('ul', 'ship-legend');
    const log = element('div', 'ship-log');

    this.scenery.setAttribute('aria-hidden', 'true');
    this.roster.setAttribute('role', 'group');
    this.roster.setAttribute('aria-label', 'Экипаж');
    this.stage.append(this.scenery, this.loungeSign, this.workSign, this.roster, this.empty);
    this.viewport.append(this.stage);

    for (const kind of ACTIVITY_KEYS) {
      const item = element('li', 'ship-legend__item');
      const count = textSpan('ship-legend__count', '0');
      item.append(element('i', `ship-legend__dot ship-legend__dot--${kind}`), textSpan('', ACTIVITY_LEGEND[kind]), count);
      this.counts.set(kind, count);
      legend.append(item);
    }

    this.log.setAttribute('role', 'status');
    log.append(textSpan('ship-log__label', 'Судовой журнал'), this.log);
    this.questionsDialog.setAttribute('aria-labelledby', 'ship-questions-title');
    this.questionStatus.setAttribute('role', 'status');
    status.append(legend, log, this.questionStatus);
    deck.append(this.viewport, status);
    layout.append(deck, this.activityPanel.root);
    container.append(layout, this.questionsDialog);
    this.reducedMotion.addEventListener('change', () => {
      if (this.reducedMotion.matches) {
        this.stopMotion();
        for (const member of this.crew.values()) {
          if (member.destination) this.setBerth(member, member.destination);
        }
        this.renderLog();
      }
    });
  }

  render({ projectId, pipeline, run, agents, activities, visible }: ShipState): void {
    const scope = JSON.stringify([projectId, pipeline?.id]);
    const samePipeline = scope === this.scope;
    const sameRun = samePipeline && run?.id === this.runId;
    const rosterKey = JSON.stringify([projectId, agents.map(agent => agent.id)]);
    const sameCrew = this.rosterKey === rosterKey;
    const animateWalk = samePipeline && sameCrew && this.visible && visible && !this.reducedMotion.matches;

    if (!sameRun || !visible || run?.control !== 'active' || !sameCrew) {
      this.stopMotion();
    }
    if (!sameRun) this.seen.clear();

    this.scope = scope;
    this.runId = run?.id;
    this.visible = visible;
    this.agentsById = new Map(agents.map(agent => [agent.id, agent]));
    if (!sameCrew) {
      this.rosterKey = rosterKey;
      this.placeCrew(agents);
    }

    this.pendingQuestions.clear();
    if (projectId !== null && pipeline && run && run.control !== 'cancelled') {
      for (const step of pipeline.steps) {
        const state = run.steps[step.id];
        const clarification = pendingClarification(state);
        const agent = this.agentsById.get(state?.agent ?? step.agent ?? '');
        if (!clarification || !agent) continue;

        const targets = this.pendingQuestions.get(agent.id) ?? [];
        targets.push({ projectId, runId: run.id, stepId: step.id, stepName: step.name, agent, clarification });
        this.pendingQuestions.set(agent.id, targets);
      }
    }

    if (this.questionsDialog.open && (!visible || !sameRun || ![...this.pendingQuestions.values()].some(
      targets => targets.some(target => target.clarification.id === this.openQuestionsId),
    ))) this.questionsDialog.close();

    const waiting = [...this.pendingQuestions.keys()].map(id => this.agentsById.get(id)!.name);
    const questionStatus = waiting.length ? `Ждут ответов: ${waiting.join(', ')}` : '';
    if (this.questionStatus.textContent !== questionStatus) this.questionStatus.textContent = questionStatus;

    const captions = this.activityPanel.render(pipeline, run, this.agentsById);
    const counts = { work: 0, wait: 0, rest: 0 };
    for (const agent of agents) {
      const member = this.crew.get(agent.id)!;
      const activity = activities.get(agent.id) ?? { kind: 'rest', text: 'отдыхает', atDesk: false };
      this.moveCrew(member, activity.atDesk ? member.work : member.rest, animateWalk);
      member.button.dataset.activity = activity.kind;
      member.button.title = `${agent.name} · ${agent.role}\n${ACTIVITY_KIND_LABELS[activity.kind]} · ${activity.text}`;
      member.button.setAttribute('aria-label', `${agent.name}, ${activity.text}. Открыть профиль`);
      member.name.textContent = agent.name;
      member.signal.textContent = REST_SIGNS[activity.text] ?? ACTIVITY_SIGN[activity.kind];
      const count = this.pendingQuestions.get(agent.id)?.reduce((total, item) => total + item.clarification.questions.length, 0) ?? 0;
      member.questions.hidden = count === 0;
      member.questions.textContent = `? ${count}`;
      member.questions.setAttribute('aria-label', `Ответить на вопросы · ${agent.name} (${count})`);
      const caption = count === 0 ? captions.get(agent.id) : undefined;
      const text = caption?.text ?? '';
      member.speech.hidden = text.length === 0;
      member.speech.classList.toggle('crew-speech--action', caption?.kind === 'action');
      if (member.speech.textContent !== text) member.speech.textContent = text;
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

  openQuestions(agentId: string, stepId?: string): void {
    const target = this.pendingQuestions.get(agentId)?.find(item => stepId === undefined || item.stepId === stepId);
    if (!target || this.questionsDialog.open) return;

    const form = element('form', 'ship-questions__form');
    const title = element('h2');
    const step = element('p', 'ship-questions__step');
    const actions = element('div', 'ship-questions__actions');
    const close = element('button', 'btn');
    const submit = element('button', 'btn ship-questions__submit');
    const error = element('div', 'ship-questions__error');
    title.id = 'ship-questions-title';
    title.textContent = `Вопросы · ${target.agent.name}`;
    step.textContent = target.stepName;
    close.type = 'button';
    close.textContent = 'Закрыть';
    close.addEventListener('click', () => this.questionsDialog.close());
    submit.type = 'submit';
    submit.textContent = 'Отправить ответы';
    error.setAttribute('role', 'alert');

    form.append(title, step);
    const fields = target.clarification.questions.map(question => {
      const label = element('label', 'ship-questions__field');
      const answer = element('textarea');
      answer.required = true;
      answer.rows = 3;
      answer.maxLength = MAX_ANSWER_LENGTH;
      answer.addEventListener('input', () => answer.setCustomValidity(''));
      label.append(textSpan('', question), answer);
      form.append(label);
      return answer;
    });
    actions.append(close, submit);
    form.append(error, actions);

    let saving = false;
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (saving) return;
      const answers = fields.map(field => field.value.trim());
      const empty = fields.find((_, index) => !answers[index]);
      if (empty) {
        empty.setCustomValidity('Введите ответ');
        empty.reportValidity();
        return;
      }
      saving = true;
      submit.disabled = true;
      fields.forEach(field => { field.readOnly = true; });
      error.textContent = '';
      void this.submitAnswers(target, answers).then(() => {
        if (form.isConnected && this.questionsDialog.open) this.questionsDialog.close();
      }).catch((failure: unknown) => {
        error.textContent = failure instanceof Error ? failure.message : String(failure);
        saving = false;
        submit.disabled = false;
        fields.forEach(field => { field.readOnly = false; });
      });
    });
    this.openQuestionsId = target.clarification.id;
    this.questionsDialog.replaceChildren(form);
    this.questionsDialog.showModal();
  }

  private placeCrew(agents: AgentProfile[]): void {
    const plan = drawShip(this.scenery, agents.length);
    this.stage.style.aspectRatio = `${DECK_WIDTH} / ${this.scenery.height}`;
    this.container.style.setProperty('--ship-aspect', String(DECK_WIDTH / this.scenery.height));
    this.setPosition(this.loungeSign, ...plan.loungeSign);
    this.setPosition(this.workSign, ...plan.workSign);
    for (const member of this.crew.values()) member.walk?.cancel();
    this.crew.clear();
    this.empty.hidden = agents.length > 0;
    this.roster.replaceChildren();

    for (const [index, agent] of agents.entries()) {
      const position = element('div', 'crew-member');
      const button = element('button', 'crew-agent');
      const sprite = element('span', 'crew-agent__sprite');
      const sheet = element('canvas');
      const name = textSpan('crew-agent__name', agent.name);
      const signal = element('span', 'crew-agent__signal');
      const message = element('span', 'crew-agent__message');
      const questions = element('button', 'crew-agent-questions');
      const speech = textSpan('crew-speech', '');
      speech.hidden = true;
      speech.setAttribute('aria-hidden', 'true');

      button.type = 'button';
      button.dataset.agent = agent.id;
      button.style.setProperty('--crew-delay', `-${index * 173}ms`);
      button.addEventListener('click', () => {
        const profile = this.agentsById.get(agent.id);
        if (profile) this.openAgent(profile.file);
      });
      questions.type = 'button';
      questions.hidden = true;
      questions.title = 'Ответить на вопросы';
      questions.setAttribute('aria-haspopup', 'dialog');
      questions.addEventListener('click', () => this.openQuestions(agent.id));
      sprite.setAttribute('aria-hidden', 'true');
      signal.setAttribute('aria-hidden', 'true');
      message.setAttribute('aria-hidden', 'true');
      drawCrewSprite(sheet, hashOf(agent.id), hashOf(`${agent.id}#hat`));
      sprite.append(sheet);
      button.append(sprite, signal, message, name);
      position.append(button, questions, speech);
      this.roster.append(position);
      this.crew.set(agent.id, {
        position, button, name, signal, questions, speech, ...plan.crew[index]!, berth: null, destination: null, walk: null,
      });
    }
  }

  private setPosition(node: HTMLElement, x: number, y: number): void {
    node.style.left = `${x / DECK_WIDTH * 100}%`;
    node.style.top = `${y / this.scenery.height * 100}%`;
  }

  private setBerth(member: CrewMember, berth: Berth): void {
    member.walk?.cancel();
    member.walk = null;
    member.berth = berth;
    member.destination = berth;
    member.position.dataset.room = berth === member.rest ? 'rest' : 'work';
    member.position.removeAttribute('data-walking');
    this.setPosition(member.position, berth.x, berth.y);
  }

  private moveCrew(member: CrewMember, berth: Berth, animate: boolean): void {
    if (!animate || !member.berth) {
      if (member.walk || member.berth !== berth) this.setBerth(member, berth);
      return;
    }
    if (member.destination === berth) return;

    member.destination = berth;
    if (member.walk) {
      member.walk.reverse();
      return;
    }

    if (this.motion) {
      this.motion.cancel();
      this.clearHandoff();
    }
    const { frames, duration } = walkRoute(member.berth, berth);
    member.position.dataset.walking = 'true';
    const motion = member.position.animate(frames, { duration, fill: 'both' });
    member.walk = motion;
    motion.onfinish = () => {
      if (member.walk !== motion || !member.destination) return;
      this.setBerth(member, member.destination);
      this.playNext();
      this.renderLog();
    };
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
      this.crew.get(this.activeHandoff.from)?.position.removeAttribute('data-walking');
      this.crew.get(this.activeHandoff.from)?.position.removeAttribute('data-handoff');
      this.crew.get(this.activeHandoff.to)?.position.removeAttribute('data-receiving');
    }
    this.motion = null;
    this.activeHandoff = null;
  }

  private playNext(): void {
    if (this.motion || [...this.crew.values()].some(member => member.walk)) return;
    const handoff = this.queue.shift();
    if (!handoff) return;

    const from = this.crew.get(handoff.from)!;
    const to = this.crew.get(handoff.to)!;
    const { frames, duration } = walkRoute(from.berth!, to.berth!, true);

    this.activeHandoff = handoff;
    this.stage.style.setProperty('--handoff-duration', `${duration}ms`);
    from.position.dataset.walking = 'true';
    from.position.dataset.handoff = 'true';
    to.position.dataset.receiving = 'true';
    const motion = from.position.animate(frames, { duration });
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
