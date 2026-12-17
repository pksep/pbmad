import type { ProjectSnapshot } from '../shared/types.js';
import { element, icon, textSpan } from './dom.js';
import { documentIcon, TIER_COLORS } from './icons.js';
import { latestRun } from './selectors.js';

export interface SidebarCallbacks {
  onSelectPipeline: (id: string) => void;
  onSelectFile: (file: string) => void;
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

  const pipelines = createSection('Пайплайны');

  for (const pipeline of snapshot.pipelines) {
    const run = latestRun(snapshot, pipeline.id);
    const button = createButton(pipeline.id === selectedPipelineId);
    const text = element('span', 'sidebar__text');

    text.append(textSpan('sidebar__name', pipeline.name), textSpan('sidebar__meta', `${pipeline.steps.length} шагов`));
    button.append(icon(run?.status ?? 'queued'), text);
    button.title = pipeline.when;
    button.addEventListener('click', () => callbacks.onSelectPipeline(pipeline.id));
    pipelines.list.append(wrap(button));
  }

  if (snapshot.pipelines.length === 0) {
    pipelines.list.append(textSpan('sidebar__hint', 'Нет пайплайнов в .pbmad/pipelines'));
  }

  const rules = createSection('Правила');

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
    const text = element('span', 'sidebar__text');

    dot.style.background = TIER_COLORS[agent.model] ?? '#8b949e';
    text.append(textSpan('sidebar__name', agent.name), textSpan('sidebar__meta', `${agent.model} · ${agent.role}`));
    button.append(dot, text);
    button.addEventListener('click', () => callbacks.onSelectFile(agent.file));
    agents.list.append(wrap(button));
  }

  container.replaceChildren(pipelines.root, rules.root, agents.root);
}

function createSection(title: string): SidebarSection {
  const root = element('section', 'sidebar__section');
  const list = element('ul', 'sidebar__list');

  root.append(textSpan('sidebar__title', title), list);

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
