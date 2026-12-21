import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { join, relative } from 'node:path';

import { readRunContextScope, runContextDir } from './context-store.js';
import { loadProject } from './project.js';
import { projectTarget } from './project-context.js';
import { readRun, runFile, updateRunStep } from './runs.js';
import type { VerifyOptions } from './types.js';
import type { Pipeline, PipelineStep, Run, RunStepState, StepStatus } from '../shared/types.js';

function acquireStepLock(path: string): number {
  try {
    return openSync(path, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Для этого шага уже запущена проверка');
    throw error;
  }
}

function ensureReady(run: Run, pipeline: Pipeline, step: PipelineStep): void {
  if (!Object.hasOwn(run.steps, step.id)) throw new Error(`Шаг «${step.id}» отсутствует в журнале запуска`);

  const pending = step.needs.filter(id => {
    const status = Object.hasOwn(run.steps, id) ? run.steps[id]?.status : undefined;
    const dependency = pipeline.steps.find(item => item.id === id);
    return status !== 'success' && status !== 'skipped'
      && !(status === 'waiting' && dependency?.type === 'gate' && !dependency.blocking);
  });
  if (pending.length) throw new Error('Завершите зависимости шага: ' + pending.join(', '));
}

function matrixStatus(step: PipelineStep, matrix: Record<string, StepStatus>): StepStatus {
  const statuses = step.matrix.map(check => Object.hasOwn(matrix, check) ? matrix[check] : undefined);
  if (statuses.includes('failure')) return 'failure';
  return statuses.every(status => status === 'success' || status === 'skipped') ? 'success' : 'in_progress';
}

async function executeCheck([program, ...args]: VerifyOptions['command'], cwd: string, fd: number): Promise<{ code: number; ending: string }> {
  const child = spawn(program, args, { cwd, shell: false, windowsHide: true, stdio: ['inherit', fd, fd] });
  const interrupt = (): void => { child.kill('SIGINT'); };
  const terminate = (): void => { child.kill('SIGTERM'); };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  try {
    return await new Promise(resolve => {
      let error: NodeJS.ErrnoException | undefined;
      child.once('error', value => { error = value; });
      child.once('close', (status, signal) => {
        const code = error ? 1 : status ?? 1;
        const ending = error ? `ошибка запуска (${error.code ?? error.name})`
          : signal ? `сигнал ${signal}` : `код ${code}`;
        resolve({ code, ending });
      });
    });
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

export async function verifyRunStep({ dir, runId, stepId, command, check }: VerifyOptions): Promise<{ code: number; summary: string; log: string }> {
  const initial = readRun(runFile(dir, runId));
  if (!initial) throw new Error(`Запуск «${runId}» не найден`);

  const snapshot = loadProject(dir, false);
  const pipeline = snapshot.pipelines.find(item => item.id === initial.pipeline);
  const step = pipeline?.steps.find(item => item.id === stepId);
  if (!pipeline || !step || step.type !== 'agent') throw new Error(`Шаг «${stepId}» не является шагом агента`);
  if (check !== undefined && !step.matrix.includes(check)) throw new Error(`Проверка «${check}» отсутствует в матрице шага`);
  if (check === undefined && step.matrix.length) throw new Error('Укажите --check для одной проверки из матрицы шага');
  ensureReady(initial, pipeline, step);

  const cwd = projectTarget(snapshot.root, readRunContextScope(dir, runId), step.repo);
  const folder = runContextDir(dir, runId);
  mkdirSync(folder, { recursive: true });
  const lockPath = join(folder, `verify-${encodeURIComponent(stepId)}.lock`);
  const lock = acquireStepLock(lockPath);
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
  const log = join(folder, `verify-${encodeURIComponent(stepId)}-${stamp}.log`);
  const logRef = relative(snapshot.dir, log).replaceAll('\\', '/');

  try {
    const fd = openSync(log, 'wx', 0o600);
    let active: RunStepState | undefined;
    let code: number;
    let ending: string;
    const started = performance.now();
    try {
      const current = readRun(runFile(dir, runId));
      const matrix = check === undefined ? undefined : { ...current?.steps[stepId]?.matrix, [check]: 'in_progress' as const };
      active = updateRunStep(dir, runId, stepId, { status: 'in_progress', note: logRef, matrix }, {
        validate: run => {
          ensureReady(run, pipeline, step);
          if (current?.updatedAt !== run.updatedAt) throw new Error('Запуск изменился до старта проверки. Повторите команду.');
        },
      }).steps[stepId];
      ({ code, ending } = await executeCheck(command, cwd, fd));
      writeSync(fd, '\nPBMAD: ' + ending + '\n');
    } finally {
      closeSync(fd);
    }

    const elapsed = ((performance.now() - started) / 1000).toFixed(2);
    const checkStatus = code === 0 ? 'success' : 'failure';
    const matrix: Record<string, StepStatus> | undefined = check === undefined
      ? undefined : { ...active?.matrix, [check]: checkStatus };
    const status = matrix ? matrixStatus(step, matrix) : checkStatus;
    const summary = `Проверка ${checkStatus === 'success' ? 'прошла' : 'завершилась с ошибкой'} (${ending}, ${elapsed} с).`;
    const note = `${check ? check + ': ' : ''}${summary} Лог: ${logRef}`;
    updateRunStep(dir, runId, stepId, {
      status, matrix, note,
      result: status === 'in_progress' ? undefined : {
        summary: matrix ? `Матрица шага: ${status}. Последняя проверка: ${summary}` : summary,
      },
    }, {
      validate: run => {
        ensureReady(run, pipeline, step);
        if (JSON.stringify(run.steps[stepId]) !== JSON.stringify(active)) throw new Error(`Шаг изменился во время проверки. Лог: ${logRef}`);
      },
    });
    return { code: status === 'failure' ? code || 1 : code, summary: `${runId} / ${stepId}: ${status}. ${note}`, log };
  } finally {
    closeSync(lock);
    unlinkSync(lockPath);
  }
}
