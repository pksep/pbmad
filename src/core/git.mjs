import { execFileSync } from 'node:child_process';

function git(root, args) {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    }).trim();
  } catch {
    return null;
  }
}

export function checkoutRevision(root) {
  return git(root, ['rev-parse', '--verify', 'HEAD']);
}

export function cleanCheckoutRevision(root) {
  const state = checkoutState(root);
  return state && !state.dirty ? state.revision : null;
}

export function checkoutState(root) {
  const status = git(root, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal', '--', '.', ':(exclude,top).pbmad']);
  if (!status) return null;

  const lines = status.split(/\r?\n/);
  const revision = lines.find(line => line.startsWith('# branch.oid '))?.slice('# branch.oid '.length);
  const branch = lines.find(line => line.startsWith('# branch.head '))?.slice('# branch.head '.length);
  return { revision: revision && revision !== '(initial)' ? revision : null, branch: branch ?? null,
    dirty: lines.some(line => !line.startsWith('# ')) };
}

export function trackedFiles(root, names) {
  if (!names.length) return [];

  const patterns = names.map(name => ':(glob)**/' + name);
  return (git(root, ['ls-files', '-z', '--', ...patterns]) ?? '').split('\0').filter(Boolean);
}
