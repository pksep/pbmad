import type { FileKind, ProjectSnapshot } from '../shared/types.js';
import { element, icon, iconButton, textSpan } from './dom.js';
import { documentIcon, TIER_COLORS } from './icons.js';
import { latestRun } from './selectors.js';

export interface SidebarCallbacks {
  onSelectPipeline: (id: string) => void;
  onSelectFile: (file: string) => void;
  onCreate: (kind: FileKind) => void;
}

interface SidebarSection {
  root: HTMLElement;
  list: HTMLElement;
}

export function renderSidebar(
  container: HTMLElement,
  snapshot: ProjectSnapshot | null,
  selectedPipelineId: string | null,
  openFile: string | null,
  callbacks: SidebarCallbacks,
): void {
  if (snapshot === null) {
    container.replaceChildren(textSpan('sidebar__hint', 'Загрузка…'));

    return;
  }

  const pipelines = createSection('Пайплайны', () => callbacks.onCreate('pipeline'));

  for (const pipeline of snapshot.pipelines) {
    const run = latestRun(snapshot, pipeline.id);
    const button = createButton(pipeline.id === selectedPipelineId);

    button.append(icon(run?.status ?? 'queued'), textSpan('sidebar__name', pipeline.name));
    button.title = pipeline.when;
    button.addEventListener('click', () => callbacks.onSelectPipeline(pipeline.id));
    pipelines.list.append(wrap(button));
  }

  if (snapshot.pipelines.length === 0) {
    pipelines.list.append(textSpan('sidebar__hint', 'Нет пайплайнов в .pbmad/pipelines'));
  }

  const rules = createSection('Правила', () => callbacks.onCreate('rule'));

  for (const rule of snapshot.rules) {
    const button = createButton(rule.file === openFile);
    const glyph = element('span', 'sidebar__glyph');

    glyph.innerHTML = documentIcon();
    button.append(glyph, textSpan('sidebar__name', rule.title));
    button.addEventListener('click', () => callbacks.onSelectFile(rule.file));
    rules.list.append(wrap(button));
  }

  const agents = createSection('Агенты');

  for (const agent of snapshot.agents) {
    const button = createButton(agent.file === openFile);
    const dot = element('i', 'agent__dot');

    dot.style.background = TIER_COLORS[agent.model] ?? '#8b949e';
    button.append(dot, textSpan('sidebar__name', agent.name));
    button.title = `${agent.model} · ${agent.role}`;
    button.addEventListener('click', () => callbacks.onSelectFile(agent.file));
    agents.list.append(wrap(button));
  }

  container.replaceChildren(pipelines.root, rules.root, agents.root);
}

function createSection(title: string, onCreate?: () => void): SidebarSection {
  const root = element('section', 'sidebar__section');
  const head = element('div', 'sidebar__head');
  const list = element('ul', 'sidebar__list');

  head.append(textSpan('sidebar__title', title));

  if (onCreate !== undefined) {
    const add = iconButton('plus', `Создать: ${title.toLowerCase()}`);

    add.classList.add('icon-button--small');
    add.addEventListener('click', onCreate);
    head.append(add);
  }

  root.append(head, list);

  return { root, list };
}

function wrap(child: HTMLElement): HTMLElement {
  const item = element('li', 'sidebar__item');

  item.append(child);

  return item;
}

function createButton(isActive: boolean): HTMLButtonElement {
  const button = element('button', 'sidebar__button');

  button.type = 'button';
  button.classList.toggle('is-active', isActive);

  return button;
}
