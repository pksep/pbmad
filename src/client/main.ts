import type { AgentActivity, AppState, EditorMode, GraphSize, ProjectMemory, SaveState, SectionId, UiIconName } from './types.js';
import {
  answerQuestions,
  controlRun,
  createFile,
  deleteFile,
  fetchFile,
  fetchProjects,
  fetchState,
  removeProject,
  saveFile,
  startRun,
  updateStep,
} from './api.js';
import { agentActivities } from './activities.js';
import { setAvatar } from './avatar.js';
import { element, icon, iconButton, textSpan } from './dom.js';
import { Editor } from './editor.js';
import { renderGraph } from './graph.js';
import { STATUS_LABELS, saveStatusIcon, uiIcon } from './icons.js';
import { STATUS_OPTIONS, isRunActive, latestRun } from './selectors.js';
import { renderSidebar } from './sidebar.js';
import { Ship } from './ship.js';
import { isEditableFile, isRecord } from '../shared/guards.js';
import { pendingClarification } from '../shared/run-state.js';
import type {
  AgentProfile,
  ChangeEvent,
  FileKind,
  Pipeline,
  PipelineStep,
  Problem,
  ProjectInfo,
  ProjectSnapshot,
  StepStatus,
} from '../shared/types.js';

const SAVE_DELAY_MS = 350;
const REFRESH_DELAY_MS = 120;
const TOAST_MS = 4500;
const DELETE_ARM_MS = 4000;
const DEFAULT_SIDE_WIDTH = 480;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.5;

const SAVE_STATUS_LABELS: Record<SaveState, string> = {
  saved: 'Сохранено',
  saving: 'Сохранение…',
  error: 'Не сохранено',
  conflict: 'Изменён снаружи',
};

const EDITOR_MODES: ReadonlyArray<{ mode: EditorMode; label: string; icon: UiIconName }> = [
  { mode: 'split', label: 'Сплит', icon: 'split' },
  { mode: 'edit', label: 'Редактор', icon: 'edit' },
  { mode: 'preview', label: 'Просмотр', icon: 'preview' },
];

const SIDEBAR_STORAGE_KEY = 'pbmad.sidebar.collapsed';

const state: AppState = {
  projects: [],
  projectId: null,
  snapshot: null,
  selectedPipelineId: null,
  selectedStepId: null,
  openFile: null,
  savedText: '',
  clientId: `web-${Math.random().toString(36).slice(2, 10)}`,
  connected: false,
};

const projectMemory = new Map<string, ProjectMemory>();

let editor: Editor;
let ship: Ship;
let saveStatus: SaveState = 'saved';
let externalChange = false;
let deleteArmed = false;
let deleteTimer: number | null = null;
let saveTimer: number | null = null;
let refreshTimer: number | null = null;
let saveChain: Promise<void> = Promise.resolve();
let zoom = 1;
let sideOpen = false;
let pipelineView: 'ship' | 'graph' = 'ship';
let panMode = false;
let collapsedSections: Record<string, boolean> = loadCollapsed();
let graphSize: GraphSize = { width: 0, height: 0 };

function byId<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);

  if (found === null) {
    throw new Error(`Элемент #${id} не найден`);
  }

  return found as T;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function notify(message: string, kind: 'info' | 'error' = 'info'): void {
  const toast = element('div', `toast toast--${kind}`);

  toast.textContent = message;
  byId('toasts').append(toast);
  window.setTimeout(() => toast.remove(), TOAST_MS);
}

function selectedPipeline(): Pipeline | null {
  const snapshot = state.snapshot;

  if (snapshot === null || state.selectedPipelineId === null) {
    return null;
  }

  return snapshot.pipelines.find((pipeline) => pipeline.id === state.selectedPipelineId) ?? null;
}

function selectedStep(): PipelineStep | null {
  const pipeline = selectedPipeline();

  if (pipeline === null || state.selectedStepId === null) {
    return null;
  }

  return pipeline.steps.find((step) => step.id === state.selectedStepId) ?? null;
}

function findAgent(id: string | null): AgentProfile | null {
  if (id === null || state.snapshot === null) {
    return null;
  }

  return state.snapshot.agents.find((agent) => agent.id === id) ?? null;
}

function remember(): void {
  if (state.projectId === null) {
    return;
  }

  projectMemory.set(state.projectId, {
    pipelineId: state.selectedPipelineId,
    stepId: state.selectedStepId,
    openFile: state.openFile,
  });
}

function updateUrl(): void {
  const params = new URLSearchParams();

  if (state.projectId !== null) {
    params.set('project', state.projectId);
  }

  if (state.selectedPipelineId !== null) {
    params.set('pipeline', state.selectedPipelineId);
  }

  window.history.replaceState(null, '', `?${params.toString()}`);
}

function statusLabel(status: StepStatus, step: PipelineStep): string {
  if (status === 'waiting' && step.type === 'gate' && !step.blocking) {
    return 'на проверке';
  }

  return STATUS_LABELS[status];
}

function pipelineIdOf(path: string): string {
  const name = path.split('/').pop() ?? path;

  return name.replace(/\.md$/i, '');
}

function loadCollapsed(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) ?? '{}');
    const result: Record<string, boolean> = {};

    if (!isRecord(parsed)) {
      return result;
    }

    for (const [key, value] of Object.entries(parsed)) {
      if (value === true) {
        result[key] = true;
      }
    }

    return result;
  } catch {
    return {};
  }
}

function toggleSection(section: SectionId): void {
  collapsedSections[section] = collapsedSections[section] !== true;

  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify(collapsedSections));
  } catch {
    // Хранилище недоступно — состояние просто не сохранится.
  }

  renderAll();
}

function currentActivities(): Map<string, AgentActivity> {
  const snapshot = state.snapshot;
  if (snapshot === null) return new Map();

  const pipeline = selectedPipeline();
  const run = pipeline === null ? null : latestRun(snapshot, pipeline.id);
  return agentActivities(snapshot.agents, pipeline, run);
}

function renderAll(): void {
  const snapshot = state.snapshot;
  const activities = currentActivities();

  renderProjectSwitch();

  if (snapshot === null) {
    byId('sidebar').replaceChildren(textSpan('sidebar__hint', state.projects.length === 0 ? 'Нет проектов' : 'Загрузка…'));
  } else {
    renderSidebar(
      byId('sidebar'),
      snapshot,
      state.selectedPipelineId,
      state.openFile,
      {
        onSelectPipeline: (id) => {
          void selectPipeline(id);
        },
        onSelectFile: (file) => {
          void openFile(file);
        },
        onCreate: (kind) => {
          openCreateForm(kind);
        },
        onToggle: (section) => {
          toggleSection(section);
        },
      },
      { collapsed: collapsedSections, activities, projectId: state.projectId },
    );
  }

  renderHeader();
  renderPipelineView(activities);
  renderInspector();
  renderEditorHead();
  renderLive();
}

function renderProjectSwitch(): void {
  const select = byId<HTMLSelectElement>('project-switch');
  const close = byId('project-close');

  select.replaceChildren();

  for (const project of state.projects) {
    const option = element('option');

    option.value = project.id;
    option.textContent = project.name;
    option.selected = project.id === state.projectId;
    select.append(option);
  }

  select.disabled = state.projects.length < 2;
  select.title = state.snapshot?.dir ?? '';
  close.hidden = state.projects.length < 2;
}

function renderLive(): void {
  const live = byId('live');

  live.classList.toggle('is-online', state.connected);
  live.replaceChildren(element('i'), textSpan('', state.connected ? 'На связи' : 'Нет связи'));
  live.title = state.connected ? 'Обновления в реальном времени' : 'Нет связи с сервером';
}

function renderHeader(): void {
  const container = byId('pipeline-header');
  const meta = byId('pipeline-rules');
  const pipeline = selectedPipeline();
  const snapshot = state.snapshot;

  meta.replaceChildren();
  meta.hidden = true;
  if (pipeline === null || snapshot === null) {
    container.replaceChildren(textSpan('empty-hint', snapshot === null ? 'Нет проектов' : 'Пайплайнов нет'));

    return;
  }

  const run = latestRun(snapshot, pipeline.id);
  const top = element('div', 'pipeline__top');
  const title = element('div', 'pipeline__title');
  const heading = element('h1');
  const controls = element('div', 'pipeline__controls');
  const description = element('p', 'pipeline__description');
  const edit = iconButton('edit', 'Открыть файл пайплайна');

  heading.textContent = pipeline.name;
  heading.title = pipeline.when;
  title.append(icon(run?.status ?? 'queued'), heading);
  description.textContent = pipeline.description;
  description.hidden = !pipeline.description;
  edit.addEventListener('click', () => {
    void openFile(pipeline.file);
  });
  controls.append(edit);

  if (run !== null) {
    const states = Object.values(run.steps);
    const done = states.filter((step) => step.status === 'success' || step.status === 'skipped').length;

    title.append(textSpan('pipeline__progress', `${done}/${states.length}`));
  }

  if (run !== null && isRunActive(run)) {
    const isPaused = run.control === 'paused';
    const status = run.status === 'waiting' && Object.values(run.steps).some(pendingClarification)
      ? 'ждёт ответов пользователя' : STATUS_LABELS[run.status];
    const toggle = iconButton(isPaused ? 'play' : 'pause', isPaused ? 'Продолжить' : 'Пауза');
    const cancel = iconButton('stop', 'Отменить запуск');

    cancel.classList.add('icon-button--danger');
    toggle.addEventListener('click', () => {
      void handleRunControl(run.id, isPaused ? 'resume' : 'pause');
    });
    cancel.addEventListener('click', () => {
      void handleRunControl(run.id, 'cancel');
    });
    controls.append(textSpan('pipeline__status', status), toggle, cancel);
  } else {
    const startButton = iconButton('play', 'Запустить');

    startButton.classList.add('icon-button--primary', 'pipeline__start');
    startButton.append(textSpan('', 'Запустить'));
    startButton.addEventListener('click', () => {
      void handleStartRun();
    });
    controls.append(startButton);
  }

  top.append(title, controls);

  const rules = new Map(snapshot.rules.map(rule => [rule.id, rule]));
  for (const ruleId of pipeline.rules) {
    const rule = rules.get(ruleId);
    const chip = element('button', 'chip');

    chip.type = 'button';
    chip.textContent = rule?.title ?? ruleId;
    chip.title = 'Открыть правило';
    chip.addEventListener('click', () => {
      if (rule !== undefined) {
        void openFile(rule.file);
      }
    });
    meta.append(chip);
  }

  const problems = snapshot.problems.filter((problem) => problem.file === pipeline.file);

  meta.hidden = meta.childElementCount === 0;
  container.replaceChildren(top, description);

  if (problems.length > 0) {
    container.append(renderProblems(problems));
  }
}

function renderProblems(problems: Problem[]): HTMLElement {
  const list = element('ul', 'problems');

  for (const problem of problems) {
    const item = element('li', `problems__item problems__item--${problem.level}`);

    item.textContent = problem.message;
    list.append(item);
  }

  return list;
}

function renderPipelineView(activities: ReadonlyMap<string, AgentActivity>): void {
  const pipeline = selectedPipeline();
  const snapshot = state.snapshot;
  const showShip = pipeline !== null && pipelineView === 'ship';
  const showGraph = pipeline !== null && pipelineView === 'graph';

  byId('pipeline-toolbar').hidden = pipeline === null;
  byId('ship').hidden = !showShip;
  byId('graph-view').hidden = !showGraph;
  byId('show-ship').setAttribute('aria-pressed', String(showShip));
  byId('show-graph').setAttribute('aria-pressed', String(showGraph));
  ship.render({
    projectId: state.projectId,
    pipeline,
    run: pipeline !== null && snapshot !== null ? latestRun(snapshot, pipeline.id) : null,
    agents: snapshot?.agents ?? [],
    activities,
    visible: showShip,
  });

  if (showGraph) renderGraphArea(activities);
}

function renderGraphArea(activities: ReadonlyMap<string, AgentActivity>): void {
  const container = byId('graph');
  const pipeline = selectedPipeline();
  const snapshot = state.snapshot;

  if (pipeline === null || snapshot === null) {
    graphSize = { width: 0, height: 0 };
    container.replaceChildren(textSpan('empty-hint', 'Выберите пайплайн'));

    return;
  }

  const agents = new Map(snapshot.agents.map((agent) => [agent.id, agent]));
  const scrollLeft = container.scrollLeft;
  const scrollTop = container.scrollTop;

  graphSize = renderGraph(
    container,
    pipeline,
    agents,
    latestRun(snapshot, pipeline.id),
    state.selectedStepId,
    {
      onSelectStep: (stepId) => {
        void selectStep(stepId);
      },
    },
    activities,
    state.projectId,
  );

  container.scrollLeft = scrollLeft;
  container.scrollTop = scrollTop;
  applyZoom();
}

function applyZoom(): void {
  const sizer = document.querySelector<HTMLElement>('.graph__sizer');
  const canvas = document.querySelector<HTMLElement>('.graph__canvas');
  const label = document.getElementById('zoom-label');

  if (sizer !== null && canvas !== null) {
    canvas.style.transform = `scale(${zoom})`;
    sizer.style.width = `${graphSize.width * zoom}px`;
    sizer.style.height = `${graphSize.height * zoom}px`;
  }

  if (label !== null) {
    label.textContent = `${Math.round(zoom * 100)}%`;
  }
}

function setZoom(next: number): void {
  zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
  applyZoom();
}

function initZoom(): void {
  const controls = byId('zoom');
  const graph = byId('graph');

  controls.addEventListener('click', (event: MouseEvent) => {
    const target = event.target;

    if (!(target instanceof HTMLElement)) {
      return;
    }

    const action = target.closest('button')?.dataset.zoom;

    if (action === 'in') {
      setZoom(zoom + 0.1);
    } else if (action === 'out') {
      setZoom(zoom - 0.1);
    } else if (action === 'reset') {
      setZoom(1);
    }
  });

  graph.addEventListener(
    'wheel',
    (event: WheelEvent) => {
      if (!event.ctrlKey) {
        return;
      }

      event.preventDefault();
      setZoom(zoom * (event.deltaY < 0 ? 1.1 : 0.9));
    },
    { passive: false },
  );
}

function initGraphFullscreen(): void {
  const view = byId('graph-view');
  const button = byId('graph-fullscreen');

  function updateButton(): void {
    const expanded = document.fullscreenElement === view || view.classList.contains('is-expanded');
    const label = expanded ? 'Выйти из полноэкранного режима' : 'На весь экран';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(expanded));
    button.classList.toggle('is-active', expanded);
    button.innerHTML = uiIcon(expanded ? 'restore' : 'fit');
  }

  button.addEventListener('click', async () => {
    if (document.fullscreenElement === view) {
      try {
        await document.exitFullscreen();
      } catch {
        notify('Не удалось выйти из полноэкранного режима', 'error');
      }
    } else if (view.classList.contains('is-expanded')) {
      view.classList.remove('is-expanded');
    } else if (document.fullscreenEnabled) {
      try {
        await view.requestFullscreen();
      } catch {
        view.classList.add('is-expanded');
      }
    } else {
      view.classList.add('is-expanded');
    }

    updateButton();
  });

  document.addEventListener('fullscreenchange', updateButton);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && view.classList.contains('is-expanded')) {
      view.classList.remove('is-expanded');
      updateButton();
      button.focus();
    }
  });
  updateButton();
}

function applySide(): void {
  const workspace = document.querySelector<HTMLElement>('.workspace');
  const button = byId('toggle-side');

  if (workspace === null) {
    return;
  }

  workspace.classList.toggle('is-side-closed', !sideOpen);
  button.classList.toggle('is-active', sideOpen);
}

function showSide(): void {
  if (sideOpen) {
    return;
  }

  sideOpen = true;
  applySide();
}

function initSideToggle(): void {
  byId('toggle-side').addEventListener('click', () => {
    sideOpen = !sideOpen;
    applySide();
  });

  applySide();
}

function initPan(): void {
  const graph = byId('graph');
  const toggle = byId('pan-toggle');
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;

  toggle.addEventListener('click', () => {
    panMode = !panMode;
    toggle.classList.toggle('is-active', panMode);
    graph.classList.toggle('is-pannable', panMode);
  });

  graph.addEventListener('mousedown', (event: MouseEvent) => {
    if (!panMode || event.button !== 0) {
      return;
    }

    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    startLeft = graph.scrollLeft;
    startTop = graph.scrollTop;
    graph.classList.add('is-panning');
    event.preventDefault();
  });

  window.addEventListener('mousemove', (event: MouseEvent) => {
    if (!dragging) {
      return;
    }

    graph.scrollLeft = startLeft - (event.clientX - startX);
    graph.scrollTop = startTop - (event.clientY - startY);
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) {
      return;
    }

    dragging = false;
    graph.classList.remove('is-panning');
  });
}

function initProjectSwitch(): void {
  const select = byId<HTMLSelectElement>('project-switch');

  select.addEventListener('change', () => {
    void switchProject(select.value);
  });

  byId('project-close').addEventListener('click', () => {
    void closeProject();
  });
}

function renderInspector(): void {
  const container = byId('inspector');
  const step = selectedStep();
  const pipeline = selectedPipeline();
  const snapshot = state.snapshot;

  if (step === null || pipeline === null || snapshot === null) {
    container.hidden = true;
    container.replaceChildren();

    return;
  }

  const run = latestRun(snapshot, pipeline.id);
  const stepState = run?.steps[step.id];
  const agent = findAgent(step.agent);
  const head = element('div', 'inspector__head');
  const title = element('div', 'inspector__title');

  title.append(icon(stepState?.status ?? 'queued'), textSpan('inspector__name', step.name));
  head.append(title);

  if (run && run.control !== 'cancelled' && pendingClarification(stepState)) {
    const answer = element('button', 'btn btn--small');
    answer.type = 'button';
    answer.textContent = 'Ответить на вопросы';
    answer.addEventListener('click', () => {
      pipelineView = 'ship';
      renderPipelineView(currentActivities());
      const agentId = stepState?.agent ?? step.agent;
      if (agentId !== null) ship.openQuestions(agentId, step.id);
    });
    head.append(answer);
  } else if (run !== null) {
    const select = element('select', 'select');

    for (const status of STATUS_OPTIONS) {
      const option = element('option');

      option.value = status;
      option.textContent = statusLabel(status, step);
      option.selected = status === (stepState?.status ?? 'queued');
      select.append(option);
    }

    select.title = 'Статус шага (вручную)';
    select.addEventListener('change', () => {
      void handleStatusChange(step.id, select.value as StepStatus);
    });
    head.append(select);
  }

  const rows = element('div', 'inspector__rows');

  if (step.type === 'gate') {
    rows.append(inspectorRow('Гейт', step.blocking ? 'ждём человека' : 'без ожидания'));
  } else if (agent === null) {
    rows.append(inspectorRow('Агент', `${step.agent ?? 'не указан'} — профиль не найден`));
  } else {
    const avatar = element('span', 'avatar avatar--20');
    const value = element('span', 'inspector__value');

    setAvatar(avatar, agent, state.projectId);
    value.append(avatar, document.createTextNode(`${agent.name} · ${agent.model}`));
    rows.append(inspectorRow('Агент', value));
  }

  if (stepState?.agent !== undefined && stepState.agent !== null && stepState.agent !== step.agent) {
    rows.append(inspectorRow('Выполняет', stepState.agent));
  }

  if (step.skills.length > 0) {
    rows.append(inspectorRow('Навыки', step.skills.join(', ')));
  }

  if (step.needs.length > 0) {
    rows.append(inspectorRow('Зависит от', step.needs.join(', ')));
  }

  if (step.repo !== null) {
    rows.append(inspectorRow('Репозиторий', step.repo));
  }

  if (step.matrix.length > 0) {
    rows.append(inspectorRow('Матрица', step.matrix.join(', ')));
  }

  if (stepState !== undefined && stepState.note.length > 0) {
    rows.append(inspectorRow('Заметка', stepState.note));
  }
  if (stepState?.result) {
    rows.append(inspectorRow('Результат', stepState.result.summary));
    for (const { text, source } of stepState.result.facts) {
      const location = source ? ` · ${source.path}${source.line === undefined ? '' : ':' + source.line}` : '';
      rows.append(inspectorRow('Факт', text + location));
    }
    for (const question of stepState.result.openQuestions) rows.append(inspectorRow('Вопрос', question));
  }

  container.hidden = false;
  container.replaceChildren(head, rows);
}

function inspectorRow(label: string, value: string | HTMLElement): HTMLElement {
  const row = element('div', 'inspector__row');
  const valueNode = element('span', 'inspector__value');

  if (typeof value === 'string') {
    valueNode.textContent = value;
  } else {
    valueNode.append(value);
  }

  row.append(textSpan('inspector__label', label), valueNode);

  return row;
}

function renderEditorHead(): void {
  const container = byId('editor-head');

  if (state.openFile === null) {
    container.replaceChildren();

    return;
  }

  const status = element('span', `editor-head__status editor-head__status--${saveStatus}`);
  const actions = element('div', 'editor-head__actions');
  const modes = element('div', 'segmented');

  status.id = 'save-status';
  status.innerHTML = saveStatusIcon(saveStatus);
  status.title = SAVE_STATUS_LABELS[saveStatus];

  if (externalChange) {
    const reload = element('button', 'btn btn--small');

    reload.type = 'button';
    reload.textContent = 'Перезагрузить';
    reload.addEventListener('click', () => {
      if (state.openFile !== null) {
        void discardAndReload(state.openFile);
      }
    });
    actions.append(reload);
  }

  if (isEditableFile(state.openFile)) {
    const remove = iconButton('trash', deleteArmed ? 'Нажмите ещё раз, чтобы удалить' : 'Удалить');

    remove.classList.add('icon-button--danger');
    remove.classList.toggle('is-armed', deleteArmed);
    remove.addEventListener('click', handleDeleteClick);
    actions.append(remove);
  }

  for (const item of EDITOR_MODES) {
    const button = iconButton(item.icon, item.label);

    button.classList.add('segmented__button');
    button.classList.toggle('is-active', editor.getMode() === item.mode);
    button.addEventListener('click', () => {
      editor.setMode(item.mode);
      renderEditorHead();
    });
    modes.append(button);
  }

  actions.append(modes);
  container.replaceChildren(textSpan('editor-head__path', state.openFile), status, actions);
}

function setSaveStatus(status: SaveState): void {
  saveStatus = status;

  const node = document.getElementById('save-status');

  if (node === null) {
    return;
  }

  node.className = `editor-head__status editor-head__status--${status}`;
  node.innerHTML = saveStatusIcon(status);
  node.title = SAVE_STATUS_LABELS[status];
}

function openCreateForm(kind: FileKind): void {
  const container = byId('sidebar-create');
  const form = element('form', 'create-form');
  const input = element('input', 'create-form__input');
  const submit = iconButton('check', 'Создать');
  const cancel = iconButton('close', 'Отмена');

  input.type = 'text';
  input.maxLength = 80;
  input.placeholder = kind === 'rule' ? 'Название правила' : 'Название пайплайна';
  submit.type = 'submit';
  cancel.addEventListener('click', closeCreateForm);
  form.addEventListener('submit', (event: SubmitEvent) => {
    event.preventDefault();
    void submitCreate(kind, input.value);
  });

  form.append(input, submit, cancel);
  container.replaceChildren(form);
  container.hidden = false;
  input.focus();
}

function closeCreateForm(): void {
  const container = byId('sidebar-create');

  container.hidden = true;
  container.replaceChildren();
}

async function submitCreate(kind: FileKind, name: string): Promise<void> {
  const projectId = state.projectId;

  if (projectId === null || name.trim().length === 0) {
    return;
  }

  try {
    const file = await createFile(projectId, kind, name);

    closeCreateForm();
    await refreshState();

    if (kind === 'pipeline') {
      state.selectedPipelineId = pipelineIdOf(file.path);
      state.selectedStepId = null;
      updateUrl();
      renderAll();
    }

    await openFile(file.path);
    notify(`Создано: ${file.path}`);
  } catch (error) {
    notify(`Не удалось создать: ${messageOf(error)}`, 'error');
  }
}

function disarmDelete(): void {
  deleteArmed = false;

  if (deleteTimer !== null) {
    window.clearTimeout(deleteTimer);
    deleteTimer = null;
  }
}

function handleDeleteClick(): void {
  const path = state.openFile;
  const projectId = state.projectId;

  if (path === null || projectId === null) {
    return;
  }

  if (!deleteArmed) {
    deleteArmed = true;
    renderEditorHead();

    if (deleteTimer !== null) {
      window.clearTimeout(deleteTimer);
    }

    deleteTimer = window.setTimeout(() => {
      deleteArmed = false;
      deleteTimer = null;
      renderEditorHead();
    }, DELETE_ARM_MS);

    return;
  }

  disarmDelete();
  void removeFile(projectId, path);
}

async function removeFile(projectId: string, path: string): Promise<void> {
  await flushSave();

  try {
    await deleteFile(projectId, path);

    state.openFile = null;
    state.savedText = '';
    externalChange = false;
    editor.showEmpty();
    remember();
    await refreshState();
    notify(`Удалено: ${path}`);
  } catch (error) {
    notify(`Не удалось удалить: ${messageOf(error)}`, 'error');
  }
}

async function loadProject(id: string): Promise<void> {
  await flushSave();
  closeCreateForm();

  const memory = projectMemory.get(id);
  const snapshot = await fetchState(id);
  const latest = snapshot.runs[0];
  const fromRun = latest === undefined ? undefined : snapshot.pipelines.find((pipeline) => pipeline.id === latest.pipeline);
  const wanted = memory?.pipelineId ?? new URLSearchParams(window.location.search).get('pipeline');
  const exists = wanted !== null && snapshot.pipelines.some((pipeline) => pipeline.id === wanted);
  const known = state.projects.find((project) => project.id === id);

  if (known !== undefined) {
    known.name = snapshot.name;
  }

  state.projectId = id;
  state.snapshot = snapshot;
  state.openFile = null;
  state.savedText = '';
  state.selectedPipelineId = exists ? wanted : (fromRun ?? snapshot.pipelines[0])?.id ?? null;
  state.selectedStepId = memory?.stepId ?? null;
  updateUrl();
  renderAll();

  const file = memory?.openFile ?? selectedPipeline()?.file ?? null;

  if (file === null) {
    editor.showEmpty();

    return;
  }

  await openFile(file, false);
}

async function switchProject(id: string): Promise<void> {
  if (id === state.projectId) {
    return;
  }

  remember();
  await loadProject(id);
}

async function closeProject(): Promise<void> {
  const id = state.projectId;

  if (id === null) {
    return;
  }

  await flushSave();

  state.projects = await removeProject(id);
  projectMemory.delete(id);
  state.projectId = null;

  const next = state.projects[0];

  if (next !== undefined) {
    await loadProject(next.id);

    return;
  }

  state.snapshot = null;
  state.selectedPipelineId = null;
  state.selectedStepId = null;
  state.openFile = null;
  state.savedText = '';
  editor.showEmpty();
  updateUrl();
  renderAll();
}

async function selectPipeline(id: string): Promise<void> {
  state.selectedPipelineId = id;
  state.selectedStepId = null;
  remember();
  updateUrl();
  renderAll();

  const pipeline = selectedPipeline();

  if (pipeline !== null) {
    await openFile(pipeline.file, false);
  }
}

async function selectStep(stepId: string | null): Promise<void> {
  state.selectedStepId = stepId;

  const pipeline = selectedPipeline();

  if (pipeline !== null && stepId !== null && state.openFile !== pipeline.file) {
    await openFile(pipeline.file);
  }

  remember();
  renderAll();

  if (stepId !== null && pipeline !== null && state.openFile === pipeline.file) {
    showSide();
    editor.revealStep(stepId);
  }
}

async function openFile(path: string, reveal = true): Promise<void> {
  await flushSave();
  disarmDelete();

  const projectId = state.projectId;

  if (projectId === null) {
    return;
  }

  try {
    const file = await fetchFile(projectId, path);

    state.openFile = file.path;
    state.savedText = file.text;
    externalChange = false;
    if (reveal) showSide();
    editor.showFile(file.text);
    setSaveStatus('saved');
  } catch (error) {
    state.openFile = null;
    state.savedText = '';
    editor.showEmpty();
    notify(`Не удалось открыть ${path}: ${messageOf(error)}`, 'error');
  }

  remember();
  renderAll();
}

async function discardAndReload(path: string): Promise<void> {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }

  const projectId = state.projectId;

  if (projectId === null) {
    return;
  }

  const file = await fetchFile(projectId, path);

  state.savedText = file.text;
  externalChange = false;
  editor.setText(file.text);
  setSaveStatus('saved');
  renderEditorHead();
}

async function reloadOpenFile(path: string): Promise<void> {
  const projectId = state.projectId;

  if (projectId === null) {
    return;
  }

  if (editor.getText() !== state.savedText) {
    externalChange = true;
    setSaveStatus('conflict');
    renderEditorHead();

    return;
  }

  try {
    const file = await fetchFile(projectId, path);

    state.savedText = file.text;
    editor.setText(file.text);
  } catch {
    state.openFile = null;
    state.savedText = '';
    editor.showEmpty();
    renderAll();
  }
}

function handleEditorInput(): void {
  setSaveStatus('saving');

  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
  }

  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void persist();
  }, SAVE_DELAY_MS);
}

function persist(): Promise<void> {
  saveChain = saveChain.then(doPersist, doPersist);

  return saveChain;
}

async function doPersist(): Promise<void> {
  const projectId = state.projectId;
  const path = state.openFile;
  const text = editor.getText();

  if (projectId === null || path === null || text === state.savedText) {
    setSaveStatus('saved');

    return;
  }

  try {
    await saveFile(projectId, path, text, state.clientId);
    state.savedText = text;
    externalChange = false;
    setSaveStatus('saved');
  } catch (error) {
    setSaveStatus('error');
    notify(`Не удалось сохранить ${path}: ${messageOf(error)}`, 'error');
  }
}

async function flushSave(): Promise<void> {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }

  await persist();
}

async function refreshState(): Promise<void> {
  const projectId = state.projectId;

  if (projectId === null) {
    return;
  }

  const snapshot = await fetchState(projectId);

  if (projectId !== state.projectId) {
    return;
  }

  state.snapshot = snapshot;

  const selectionExists = snapshot.pipelines.some((pipeline) => pipeline.id === state.selectedPipelineId);

  if (!selectionExists) {
    const latest = snapshot.runs[0];
    const fromRun = latest === undefined ? undefined : snapshot.pipelines.find((pipeline) => pipeline.id === latest.pipeline);

    state.selectedPipelineId = (fromRun ?? snapshot.pipelines[0])?.id ?? null;
    state.selectedStepId = null;
    updateUrl();
  }

  renderAll();
}

function scheduleRefresh(): void {
  if (refreshTimer !== null) {
    return;
  }

  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void refreshState().catch((error: unknown) => notify(`Ошибка обновления: ${messageOf(error)}`, 'error'));
  }, REFRESH_DELAY_MS);
}

async function handleStartRun(): Promise<void> {
  const pipeline = selectedPipeline();
  const projectId = state.projectId;

  if (pipeline === null || projectId === null) {
    return;
  }

  try {
    const run = await startRun(projectId, pipeline.id);

    await refreshState();
    notify(`Запуск создан: ${run.id}`);
  } catch (error) {
    notify(`Не удалось запустить: ${messageOf(error)}`, 'error');
  }
}

async function handleStatusChange(stepId: string, status: StepStatus): Promise<void> {
  const pipeline = selectedPipeline();
  const projectId = state.projectId;

  if (pipeline === null || projectId === null || state.snapshot === null) {
    return;
  }

  const run = latestRun(state.snapshot, pipeline.id);

  if (run === null) {
    return;
  }

  try {
    await updateStep(projectId, run.id, stepId, status);
    await refreshState();
  } catch (error) {
    notify(`Не удалось обновить шаг: ${messageOf(error)}`, 'error');
  }
}

async function handleRunControl(runId: string, action: 'pause' | 'resume' | 'cancel'): Promise<void> {
  const projectId = state.projectId;

  if (projectId === null) {
    return;
  }

  try {
    await controlRun(projectId, runId, action);
    await refreshState();
  } catch (error) {
    notify(`Не удалось изменить запуск: ${messageOf(error)}`, 'error');
  }
}

function parseChange(data: string): ChangeEvent | null {
  try {
    const parsed: unknown = JSON.parse(data);

    if (!isRecord(parsed) || typeof parsed.project !== 'string' || typeof parsed.path !== 'string') {
      return null;
    }

    return {
      project: parsed.project,
      path: parsed.path,
      origin: typeof parsed.origin === 'string' ? parsed.origin : null,
    };
  } catch {
    return null;
  }
}

function connectEvents(): void {
  const source = new EventSource('/api/events');

  source.onopen = (): void => {
    state.connected = true;
    renderLive();
  };

  source.onerror = (): void => {
    state.connected = false;
    renderLive();
  };

  source.onmessage = (event: MessageEvent<string>): void => {
    const change = parseChange(event.data);

    if (change === null || change.project !== state.projectId) {
      return;
    }

    scheduleRefresh();

    if (change.path === state.openFile && change.origin !== state.clientId) {
      void reloadOpenFile(change.path);
    }
  };
}

function initSplitter(): void {
  const splitter = byId('splitter');
  const workspace = document.querySelector<HTMLElement>('.workspace');

  if (workspace === null) {
    return;
  }

  let dragging = false;

  splitter.addEventListener('mousedown', (event: MouseEvent) => {
    event.preventDefault();
    dragging = true;
    document.body.classList.add('is-resizing');
  });

  window.addEventListener('mousemove', (event: MouseEvent) => {
    if (!dragging) {
      return;
    }

    const width = Math.min(900, window.innerWidth * 0.6, Math.max(300, window.innerWidth - event.clientX));

    workspace.style.setProperty('--side-width', `${width}px`);
  });

  window.addEventListener('mouseup', () => {
    dragging = false;
    document.body.classList.remove('is-resizing');
  });

  splitter.addEventListener('dblclick', () => {
    workspace.style.setProperty('--side-width', `${DEFAULT_SIDE_WIDTH}px`);
  });
}

async function init(): Promise<void> {
  ship = new Ship(byId('ship'), (file) => {
    void openFile(file);
  }, async (target, answers) => {
    await answerQuestions(target.projectId, target.runId, target.stepId, target.clarification.id, answers);
    scheduleRefresh();
    notify('Ответы отправлены');
  });
  editor = new Editor(
    {
      body: byId('editor-body'),
      input: byId<HTMLTextAreaElement>('editor-input'),
      preview: byId('editor-preview'),
      empty: byId('editor-empty'),
    },
    handleEditorInput,
  );

  byId('toggle-side').innerHTML = uiIcon('panel');
  byId('project-close').innerHTML = uiIcon('close');
  byId('pan-toggle').innerHTML = uiIcon('hand');

  for (const [view, iconName] of [['ship', 'ship'], ['graph', 'graph']] as const) {
    const button = byId(`show-${view}`);
    const glyph = element('span', 'pipeline-views__icon');
    glyph.innerHTML = uiIcon(iconName);
    button.prepend(glyph);
    button.addEventListener('click', () => {
      pipelineView = view;
      renderPipelineView(currentActivities());
    });
  }

  editor.showEmpty();
  initSplitter();
  initZoom();
  initGraphFullscreen();
  initPan();
  initSideToggle();
  initProjectSwitch();
  connectEvents();

  document.addEventListener('keydown', (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void flushSave();
    }
  });

  window.addEventListener('beforeunload', () => {
    void flushSave();
  });

  try {
    state.projects = await fetchProjects();

    const wanted = new URLSearchParams(window.location.search).get('project');
    const initial = state.projects.find((project) => project.id === wanted) ?? state.projects[0];

    if (initial === undefined) {
      renderAll();

      return;
    }

    await loadProject(initial.id);
  } catch (error) {
    notify(`Не удалось загрузить проекты: ${messageOf(error)}`, 'error');
  }
}

void init();
