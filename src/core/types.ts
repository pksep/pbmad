import type { AgentProfile, Pipeline, PipelineStep, ProjectSnapshot, Run, StepStatus } from '../shared/types.js';

export interface RunContextScope {
  client: string | null;
  focus: string[];
}

export interface AuditContextRow {
  group: string;
  rule: string;
  file: string;
  line: number | null;
  title: string;
  message: string;
  references: string[];
}

export interface TourContextEvidence {
  client: string;
  revision: string;
  report: string;
  routes: number;
  uncovered: number;
  steps: number;
  menuPassed: number | null;
  checks: Record<string, StepStatus>;
  rows: AuditContextRow[];
}

export type SavedTourContext = TourContextEvidence & { runId: string };

export type StoredTourEvidence = Omit<TourContextEvidence, 'rows' | 'checks'> & {
  rows: unknown[];
  checks: Record<string, unknown>;
};

export interface ContextOptions {
  client?: string;
  focus?: string[];
  artifactRoot?: string;
  revision?: string | null;
}

export interface ContextDocuments {
  sections: Map<string, string[]>;
  rules: string[];
  rulePaths: string[];
  roleLines: (file: string) => string[];
}

export interface ContextFindings {
  first: string[];
  rest: string[];
}

export interface ContextRenderOptions {
  snapshot: ProjectSnapshot;
  pipeline: Pipeline;
  step: PipelineStep;
  profile: AgentProfile;
  run: Run;
  scope: RunContextScope;
  audit: SavedTourContext | null;
  documents: ContextDocuments;
  findings: ContextFindings;
}

export interface ContextResult {
  path: string;
  text: string;
  maxTokens: number;
  tokensUpperBound: number;
}

export interface CleanupResult {
  files: string[];
  bytes: number;
}

export interface ParsedDocument {
  frontmatter: Record<string, unknown>;
  body: string;
  error: string | null;
}

export interface StepPatch {
  status: StepStatus;
  agent?: string | null;
  note?: string;
  matrix?: Record<string, StepStatus>;
}

export interface StepOptions {
  force?: boolean;
}

export interface TourAuditOptions {
  dir: string;
  client: string;
  output?: string;
  id?: string;
  resume?: string;
  origin: string;
}

export interface MenuReview {
  status: StepStatus;
  note: string;
  passed: number | null;
}
