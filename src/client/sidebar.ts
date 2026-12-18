import type { FileKind, ProjectSnapshot } from '../shared/types.js';
import { ACTIVITY_KIND_LABELS, type AgentActivity } from './activities.js';
import { setAvatar } from './avatar.js';
import { element, icon, iconButton, textSpan } from './dom.js';
import { documentIcon, uiIcon } from './icons.js';
import { latestRun } from './selectors.js';

export type SectionId = 'pipelines' | 'rules' | 'agents';

export interface SidebarCallbacks {
  onSelectPipeline: (id: string) => void;
  onSelectFile: (file: string) => void;
  onCreate: (kind: FileKind) => void;
  onToggle: (section: SectionId) => void;
}

export interface SidebarOptions {
  collapsed: Readonly<Record<string, boolean>>;
  activities: ReadonlyMap<string, AgentActivity>;
  projectId: string | null;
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
  options: SidebarOptions,
): void {
  if (snapshot === null) {
    container.replaceChildren(textSpan('sidebar__hint', 'Загрузка…'));

    return;
  }

  const pipelines = createSection('pipelines', 'Пайплайны', options, callbacks, () => callbacks.onCreate('pipeline'));

  for (const pipeline of snapshot.pipelines) {
    const run = latestRun(snapshot, pipeline.id);
    const button = createButton(pipeline.id === selectedPipelineId);

    button.append(icon(run?.status ?? 'queued'), textSpan('sidebar__name', pipeline.name));
    button.title = pipeline.when;
    button.addEventListener('click', () => callbacks.onSelectPipeline(pipeline.id));
    pipelines.list.append(wrap(button));
  }

  if (snapshot.pipelines.length === 0) {
    pipelines.list.append(textSpan('sidebar__hint', 'Нет пайплайнов'));
  }

  const rules = createSection('rules', 'Правила', options, callbacks, () => callbacks.onCreate('rule'));

  for (const rule of snapshot.rules) {
    const button = createButton(rule.file === openFile);
    const glyph = element('span', 'sidebar__glyph');

    glyph.innerHTML = documentIcon();
    button.append(glyph, textSpan('sidebar__name', rule.title));
    button.addEventListener('click', () => callbacks.onSelectFile(rule.file));
    rules.list.append(wrap(button));
  }

  const agents = createSection('agents', 'Агенты', options, callbacks);

  for (const agent of snapshot.agents) {
    const button = createButton(agent.file === openFile);
    const avatar = element('span', 'avatar avatar--28');
    const text = element('span', 'sidebar__text');
    const activity = options.activities.get(agent.id) ?? { kind: 'rest', text: 'отдыхает' };
    const status = element('span', 'sidebar__status');
    const dot = element('i', `activity activity--${activity.kind}`);

    setAvatar(avatar, agent, options.projectId);
    const second = element('span', 'sidebar__second');

    second.append(textSpan('sidebar__role', agent.role), status);
    text.append(textSpan('sidebar__name', agent.name), second);
    status.append(dot, textSpan('sidebar__activity', activity.text));
    status.title = `${ACTIVITY_KIND_LABELS[activity.kind]}: ${activity.text}`;
    button.append(avatar, text);
    button.title = `${agent.model} · ${agent.role}\n${ACTIVITY_KIND_LABELS[activity.kind]}: ${activity.text}`;
    button.addEventListener('click', () => callbacks.onSelectFile(agent.file));
    agents.list.append(wrap(button));
  }

  container.replaceChildren(pipelines.root, rules.root, agents.root);
}

function createSection(
  id: SectionId,
  title: string,
  options: SidebarOptions,
  callbacks: SidebarCallbacks,
  onCreate?: () => void,
): SidebarSection {
  const root = element('section', 'sidebar__section');
  const head = element('div', 'sidebar__head');
  const toggle = element('button', 'sidebar__toggle');
  const chevron = element('span', 'sidebar__chevron');
  const list = element('ul', 'sidebar__list');
  const isCollapsed = options.collapsed[id] === true;

  chevron.innerHTML = uiIcon('chevron');
  toggle.type = 'button';
  toggle.title = isCollapsed ? 'Развернуть' : 'Свернуть';
  toggle.setAttribute('aria-expanded', String(!isCollapsed));
  toggle.append(chevron, textSpan('sidebar__title', title));
  toggle.addEventListener('click', () => callbacks.onToggle(id));
  head.append(toggle);

  if (onCreate !== undefined) {
    const add = iconButton('plus', `Создать: ${title.toLowerCase()}`);

    add.classList.add('icon-button--small');
    add.addEventListener('click', onCreate);
    head.append(add);
  }

  list.classList.toggle('is-collapsed', isCollapsed);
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
