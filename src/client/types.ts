import type { FileKind, ProjectInfo, ProjectSnapshot } from '../shared/types.js';
import type { UI_ICON_BODIES } from './icons.js';

export type ActivityKind = 'rest' | 'work' | 'wait';

export interface AgentActivity {
  kind: ActivityKind;
  text: string;
  atDesk: boolean;
}

export interface FileContent {
  path: string;
  text: string;
}

export interface Palette {
  background: string;
  body: string;
  accent: string;
  light: string;
  dark: string;
}

export type EditorMode = 'split' | 'edit' | 'preview';

export interface EditorElements {
  body: HTMLElement;
  input: HTMLTextAreaElement;
  preview: HTMLElement;
  empty: HTMLElement;
}

export interface TextRange {
  start: number;
  end: number;
}

export interface GraphCallbacks {
  onSelectStep: (stepId: string | null) => void;
}

export interface GraphSize {
  width: number;
  height: number;
}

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

export interface SidebarSection {
  root: HTMLElement;
  list: HTMLElement;
}

export interface AppState {
  projects: ProjectInfo[];
  projectId: string | null;
  snapshot: ProjectSnapshot | null;
  selectedPipelineId: string | null;
  selectedStepId: string | null;
  openFile: string | null;
  savedText: string;
  clientId: string;
  connected: boolean;
}

export interface ProjectMemory {
  pipelineId: string | null;
  stepId: string | null;
  openFile: string | null;
}

export type SaveState = 'saved' | 'saving' | 'error' | 'conflict';

export type UiIconName = keyof typeof UI_ICON_BODIES;
