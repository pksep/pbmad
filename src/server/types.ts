import type { ServerResponse } from 'node:http';
import type { ProjectInfo } from '../shared/types.js';

export interface ServerOptions {
  port: number;
  host?: string;
  stateFile?: string | null;
}

export interface ServerHandle {
  url: string;
  port: number;
  closed: Promise<void>;
  projects: () => ProjectInfo[];
  register: (root: string) => ProjectInfo;
  close: () => Promise<void>;
}

export interface ProjectEntry {
  info: ProjectInfo;
  stopWatching: () => void;
}

export interface Hub {
  projects: Map<string, ProjectEntry>;
  clients: Set<ServerResponse>;
  recentOrigins: Map<string, { clientId: string; timer: NodeJS.Timeout }>;
  port: () => number;
  register: (root: string) => ProjectInfo;
  unregister: (id: string) => boolean;
  persist: (active: boolean) => void;
  shutdown: () => void;
}
