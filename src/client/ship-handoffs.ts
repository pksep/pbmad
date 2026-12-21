import type { Pipeline, Run } from '../shared/types.js';

export interface ShipHandoff {
  key: string;
  from: string;
  to: string;
  upstream: string;
  downstream: string;
  at: number;
}

export function shipHandoffs(pipeline: Pipeline, run: Run): ShipHandoff[] {
  const steps = new Map(pipeline.steps.map(step => [step.id, step]));
  const handoffs: ShipHandoff[] = [];

  for (const step of pipeline.steps) {
    const state = Object.hasOwn(run.steps, step.id) ? run.steps[step.id] : undefined;
    if (step.type !== 'agent' || !state || state.status === 'queued' || state.status === 'skipped' || state.status === 'cancelled') continue;

    const to = state.agent ?? step.agent;
    const at = Date.parse(state.startedAt ?? state.finishedAt ?? '');
    if (to === null || !Number.isFinite(at)) continue;

    for (const id of new Set(step.needs)) {
      const dependency = steps.get(id);
      const upstream = Object.hasOwn(run.steps, id) ? run.steps[id] : undefined;
      if (dependency?.type !== 'agent' || !upstream) continue;
      if (upstream.status !== 'success' && !(upstream.status === 'failure' && upstream.result)) continue;

      const from = upstream.agent ?? dependency.agent;
      const finishedAt = Date.parse(upstream.finishedAt ?? '');
      if (from === null || from === to || !Number.isFinite(finishedAt) || finishedAt > at) continue;

      handoffs.push({
        key: JSON.stringify([run.id, id, step.id, at, from, to]),
        from,
        to,
        upstream: dependency.name,
        downstream: step.name,
        at,
      });
    }
  }

  return handoffs.sort((a, b) => a.at - b.at);
}
