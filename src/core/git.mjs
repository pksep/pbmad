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
  const status = git(root, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal', '--', '.', ':(exclude,top).pbmad']);
  if (!status) return null;

  const lines = status.split(/\r?\n/);
  const revision = lines.find(line => line.startsWith('# branch.oid '))?.slice('# branch.oid '.length);
  return revision && revision !== '(initial)' && lines.every(line => line.startsWith('# ')) ? revision : null;
}
