export interface ParsedArgs {
  command: string[];
  flags: Map<string, string | boolean>;
}

export interface HubInfo {
  pid: number;
  port: number;
}
