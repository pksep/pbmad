import { computeLayout, DEFAULT_LAYOUT_OPTIONS, type GraphLayout, type LayoutInput, type LayoutNode } from '../shared/layout.js';
import type { AgentProfile, Pipeline, PipelineStep, Run, StepStatus } from '../shared/types.js';
import { ACTIVITY_KIND_LABELS, type AgentActivity } from './activities.js';
import { setAvatar } from './avatar.js';
import { element, icon } from './dom.js';
import { STATUS_LABELS } from './icons.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TAB_HEIGHT = 24;
const TITLE_HEIGHT = 40;
const AGENT_ROW_HEIGHT = 30;
const ITEM_HEIGHT = 36;
const CORNER_RADIUS = 10;
const START_NODE_ID = '__start';

export interface GraphCallbacks {
  onSelectStep: (stepId: string | null) => void;
}

export interface GraphSize {
  width: number;
  height: number;
}

export function stepStatus(run: Run | null, stepId: string): StepStatus {
  return run?.steps[stepId]?.status ?? 'queued';
}

export function renderGraph(
  container: HTMLElement,
  pipeline: Pipeline,
  agents: Map<string, AgentProfile>,
  run: Run | null,
  selectedStepId: string | null,
  callbacks: GraphCallbacks,
  activities: ReadonlyMap<string, AgentActivity>,
  projectId: string | null,
): GraphSize {
  const inputs: LayoutInput[] = [{ id: START_NODE_ID, needs: [], height: TITLE_HEIGHT }];

  for (const step of pipeline.steps) {
    inputs.push({
      id: step.id,
      needs: step.needs.length > 0 ? step.needs : [START_NODE_ID],
      height: nodeHeight(step),
    });
  }

  const layout = computeLayout(inputs, DEFAULT_LAYOUT_OPTIONS);
  const sizer = element('div', 'graph__sizer');
  const canvas = element('div', 'graph__canvas');

  canvas.style.width = `${layout.width}px`;
  canvas.style.height = `${layout.height}px`;
  canvas.append(createEdges(layout, run, selectedStepId));

  for (const node of layout.nodes) {
    if (node.id === START_NODE_ID) {
      canvas.append(createStartNode(node, run));

      continue;
    }

    const step = pipeline.steps.find((item) => item.id === node.id);

    if (step !== undefined) {
      canvas.append(createStepNode(node, step, agents, run, selectedStepId, callbacks, activities, projectId));
    }
  }

  sizer.style.width = `${layout.width}px`;
  sizer.style.height = `${layout.height}px`;
  sizer.append(canvas);
  container.replaceChildren(sizer);

  return { width: layout.width, height: layout.height };
}

function nodeHeight(step: PipelineStep): number {
  const tab = step.matrix.length > 0 ? TAB_HEIGHT : 0;

  return tab + TITLE_HEIGHT + AGENT_ROW_HEIGHT + step.matrix.length * ITEM_HEIGHT;
}

function createEdges(layout: GraphLayout, run: Run | null, selectedStepId: string | null): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');

  svg.setAttribute('class', 'edges');
  svg.setAttribute('width', String(layout.width));
  svg.setAttribute('height', String(layout.height));

  for (const edge of layout.edges) {
    const path = document.createElementNS(SVG_NS, 'path');
    const isActive = edge.to === selectedStepId || stepStatus(run, edge.to) === 'in_progress';

    path.setAttribute('class', isActive ? 'edge edge--active' : 'edge');
    path.setAttribute('d', edgePath(edge.points, CORNER_RADIUS));
    svg.append(path);
  }

  const outgoing = new Set(layout.edges.map((edge) => edge.from));

  for (const node of layout.nodes) {
    if (node.id !== START_NODE_ID) {
      svg.append(createPort(node.x, node.portY));
    }

    if (outgoing.has(node.id)) {
      svg.append(createPort(node.x + node.width, node.portY));
    }
  }

  return svg;
}

function createPort(x: number, y: number): SVGCircleElement {
  const port = document.createElementNS(SVG_NS, 'circle');

  port.setAttribute('class', 'port');
  port.setAttribute('cx', String(x));
  port.setAttribute('cy', String(y));
  port.setAttribute('r', '4');

  return port;
}

function createStartNode(node: LayoutNode, run: Run | null): HTMLElement {
  const root = placeNode(element('div', 'node node--start'), node);
  const card = element('div', 'node__card');
  const row = element('div', 'node__row');
  const name = element('span', 'node__name');

  name.textContent = 'Запрос';
  row.append(icon(run?.status ?? 'queued'), name);
  card.append(row);
  root.append(card);

  return root;
}

function createStepNode(
  node: LayoutNode,
  step: PipelineStep,
  agents: Map<string, AgentProfile>,
  run: Run | null,
  selectedStepId: string | null,
  callbacks: GraphCallbacks,
  activities: ReadonlyMap<string, AgentActivity>,
  projectId: string | null,
): HTMLElement {
  const status = stepStatus(run, step.id);
  const stepState = run?.steps[step.id];
  const actualAgentId = stepState?.agent ?? step.agent;
  const agent = actualAgentId === null ? null : agents.get(actualAgentId) ?? null;
  const root = placeNode(element('div', 'node'), node);

  root.classList.toggle('node--tabbed', step.matrix.length > 0);
  root.classList.toggle('node--gate', step.type === 'gate');
  root.classList.toggle('node--gate-async', step.type === 'gate' && !step.blocking);
  root.classList.toggle('node--selected', step.id === selectedStepId);
  root.dataset.step = step.id;

  if (step.matrix.length > 0) {
    const tab = element('div', 'node__tab');

    tab.textContent = `Matrix: ${step.id}`;
    root.append(tab);
  }

  const card = element('div', 'node__card');
  const row = element('div', 'node__row');
  const name = element('span', 'node__name');

  name.textContent = step.name;
  row.append(icon(status), name);
  card.append(
    row,
    createAgentRow(createAgentChip(step, agent, actualAgentId !== step.agent, activities.get(agent?.id ?? ''), projectId)),
  );

  for (const variant of step.matrix) {
    const item = element('div', 'node__item');
    const label = element('span', 'node__item-name');

    label.textContent = variant;
    item.append(icon(stepState?.matrix[variant] ?? status), label);
    card.append(item);
  }

  const details = [STATUS_LABELS[status]];

  if (step.type === 'gate') {
    details.push(step.blocking ? 'Ждём человека, работа стоит' : 'Отдали на проверку, работа продолжается');
  }

  if (step.description.length > 0) {
    details.push(step.description);
  }

  if (stepState?.note !== undefined && stepState.note.length > 0) {
    details.push(stepState.note);
  }

  card.title = details.join('\n');
  card.addEventListener('click', () => callbacks.onSelectStep(step.id));
  root.append(card);

  return root;
}

function placeNode(root: HTMLElement, node: LayoutNode): HTMLElement {
  root.style.left = `${node.x}px`;
  root.style.top = `${node.y}px`;
  root.style.width = `${node.width}px`;
  root.style.height = `${node.height}px`;

  return root;
}

function createAgentRow(chip: HTMLElement): HTMLElement {
  const row = element('div', 'node__agent-row');

  row.append(chip);

  return row;
}

function createAgentChip(
  step: PipelineStep,
  agent: AgentProfile | null,
  isActual: boolean,
  activity: AgentActivity | undefined,
  projectId: string | null,
): HTMLElement {
  if (step.type === 'gate') {
    const gate = createPlainChip(step.blocking ? 'гейт' : 'на проверке');

    gate.classList.add(step.blocking ? 'agent--gate' : 'agent--review');

    return gate;
  }

  if (agent === null) {
    const missing = createPlainChip(step.agent ?? 'агент?');

    missing.classList.add('agent--missing');
    missing.title = 'Агент не найден в .pbmad/agents';

    return missing;
  }

  const chip = element('span', 'agent');
  const avatar = element('span', 'avatar avatar--18');
  const name = element('span', 'agent__name');
  const tier = element('span', 'agent__tier');

  setAvatar(avatar, agent, projectId);
  name.textContent = agent.name;
  tier.textContent = agent.model;
  chip.append(avatar, name, tier);
  chip.classList.toggle('agent--actual', isActual);
  chip.title = `${agent.role}\nМодель: ${agent.model}\nСейчас: ${activity === undefined ? '—' : `${ACTIVITY_KIND_LABELS[activity.kind]}: ${activity.text}`}\nНавыки: ${agent.skills.join(', ') || '—'}`;

  return chip;
}

function createPlainChip(text: string): HTMLElement {
  const chip = element('span', 'agent');
  const name = element('span', 'agent__name');

  name.textContent = text;
  chip.append(name);

  return chip;
}

function edgePath(points: Array<[number, number]>, radius: number): string {
  const first = points[0];

  if (first === undefined) {
    return '';
  }

  const parts = [`M ${first[0]} ${first[1]}`];

  for (let index = 1; index < points.length; index += 1) {
    const current = points[index];
    const previous = points[index - 1];
    const next = points[index + 1];

    if (current === undefined || previous === undefined) {
      continue;
    }

    if (next === undefined) {
      parts.push(`L ${current[0]} ${current[1]}`);

      continue;
    }

    const incoming = direction(previous, current);
    const outgoing = direction(current, next);
    const corner = Math.min(radius, distance(previous, current) / 2, distance(current, next) / 2);
    const before = [current[0] - incoming[0] * corner, current[1] - incoming[1] * corner];
    const after = [current[0] + outgoing[0] * corner, current[1] + outgoing[1] * corner];

    parts.push(`L ${before[0]} ${before[1]}`, `Q ${current[0]} ${current[1]} ${after[0]} ${after[1]}`);
  }

  return parts.join(' ');
}

function direction(from: [number, number], to: [number, number]): [number, number] {
  const length = distance(from, to);

  if (length === 0) {
    return [0, 0];
  }

  return [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
}

function distance(from: [number, number], to: [number, number]): number {
  return Math.hypot(to[0] - from[0], to[1] - from[1]);
}
