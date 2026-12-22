export type StepType = 'agent' | 'gate';

export type StepStatus =
  | 'queued'
  | 'in_progress'
  | 'waiting'
  | 'success'
  | 'failure'
  | 'skipped'
  | 'cancelled';

export type ModelTier = 'strong' | 'balanced' | 'cheap';

export type FileKind = 'rule' | 'pipeline';

export type RunStatus = StepStatus | 'paused';

export type RunControl = 'active' | 'paused' | 'cancelled';

export interface PipelineStep {
  id: string;
  name: string;
  type: StepType;
  blocking: boolean;
  agent: string | null;
  needs: string[];
  skills: string[];
  matrix: string[];
  repo: string | null;
  description: string;
}

export interface Pipeline {
  id: string;
  name: string;
  description: string;
  when: string;
  rules: string[];
  steps: PipelineStep[];
  file: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  role: string;
  model: ModelTier;
  avatar: string | null;
  skills: string[];
  file: string;
  context?: AgentContextSettings;
}

export interface AgentContextSettings {
  maxTokens: number;
  tourAudit: 'findings' | 'qa' | null;
  project?: ProjectContextSection[];
}

export type ProjectContextSection = 'sources' | 'package' | 'checks' | 'docs' | 'git';

export interface RuleDoc {
  id: string;
  title: string;
  scope: string;
  file: string;
}

export interface RunStepState {
  status: StepStatus;
  agent: string | null;
  note: string;
  startedAt: string | null;
  finishedAt: string | null;
  matrix: Record<string, StepStatus>;
  result?: StepResult;
  clarifications?: StepClarification[];
  messages?: StepMessage[];
}

export interface StepMessage {
  agent: string;
  text: string;
  at: string;
}

export interface StepClarification {
  id: string;
  questions: string[];
  answers: string[] | null;
}

export interface StepResult {
  summary: string;
  facts: StepResultFact[];
  openQuestions: string[];
}

export interface StepResultFact {
  text: string;
  source?: StepResultSource;
}

export interface StepResultSource {
  path: string;
  line?: number;
}

export interface Run {
  id: string;
  pipeline: string;
  status: RunStatus;
  control: RunControl;
  startedAt: string;
  updatedAt: string;
  steps: Record<string, RunStepState>;
}

export interface Problem {
  level: 'error' | 'warning';
  file: string;
  message: string;
}

export interface ProjectInfo {
  id: string;
  name: string;
  root: string;
  dir: string;
}

export interface ProjectSnapshot {
  name: string;
  root: string;
  dir: string;
  repos: string[];
  rules: RuleDoc[];
  agents: AgentProfile[];
  pipelines: Pipeline[];
  runs: Run[];
  problems: Problem[];
}

export interface ChangeEvent {
  project: string;
  path: string;
  origin: string | null;
}

export interface LayoutInput {
  id: string;
  needs: string[];
  height: number;
}

export interface LayoutNode {
  id: string;
  layer: number;
  x: number;
  y: number;
  width: number;
  height: number;
  portY: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
  points: Array<[number, number]>;
}

export interface GraphLayout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

export interface LayoutOptions {
  nodeWidth: number;
  gapX: number;
  gapY: number;
  padding: number;
  portOffset: number;
}
