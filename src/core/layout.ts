import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const STATE_DIR = 'state';
const STATE_LAYOUT_FILE = 'layout.json';
const LEGACY_RUNTIME_DIRS = ['runs', 'contexts', 'artifacts'];

function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/**
 * New projects keep runtime data under .pbmad/state. Existing projects that
 * already have legacy runtime directories keep using them until a migration
 * moves the data explicitly.
 */
export function runtimeRoot(dir: string): string {
  const state = join(dir, STATE_DIR);
  if (!isDirectory(state) || !existsSync(join(state, STATE_LAYOUT_FILE))) return dir;
  if (LEGACY_RUNTIME_DIRS.some(name => existsSync(join(dir, name)))) return dir;
  return state;
}

export function runtimeDir(dir: string, name: string): string {
  return join(runtimeRoot(dir), name);
}
