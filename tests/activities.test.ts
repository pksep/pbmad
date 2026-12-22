import assert from 'node:assert/strict';
import { test } from 'bun:test';
import { agentActivities } from '../src/client/activities.js';
import { emptyStepState } from '../src/core/runs.js';
import type { AgentProfile, Pipeline, Run } from '../src/shared/types.js';

const participants = ['analyst', 'architect', 'developer', 'qa', 'release'];
const agents: AgentProfile[] = [...participants, 'other'].map(id => ({
  id, name: id, role: '', model: 'balanced', avatar: null, skills: [], file: '',
}));

function fixture(): { pipeline: Pipeline; run: Run } {
  const pipeline: Pipeline = {
    id: 'demo', name: 'Пайплайн', description: '', when: '', rules: [], file: '',
    steps: participants.map((agent, index) => ({
      id: agent, name: agent, type: 'agent', agent, blocking: false, skills: [],
      needs: participants.slice(0, index).slice(-1), matrix: [], repo: null, description: '',
    })),
  };
  const run: Run = {
    id: 'run', pipeline: pipeline.id, status: 'queued', control: 'active', startedAt: '', updatedAt: '',
    steps: Object.fromEntries(pipeline.steps.map(step => [step.id, emptyStepState()])),
  };
  return { pipeline, run };
}

test('экипаж ждёт своей очереди, а после последнего шага возвращается к отдыху', () => {
  const { pipeline, run } = fixture();
  const counts = (current: Run | null): number[] => {
    const activities = [...agentActivities(agents, pipeline, current).values()];
    return ['work', 'wait', 'rest'].map(kind => activities.filter(activity => activity.kind === kind).length);
  };

  assert.deepEqual(counts(null), [0, 0, 6]);
  assert.deepEqual(counts(run), [0, 5, 1]);
  for (const [index, id] of participants.entries()) {
    const step = run.steps[id]!;
    step.status = 'in_progress';
    assert.deepEqual(counts(run), [1, 4 - index, 1 + index]);
    step.status = 'success';
  }
  assert.deepEqual(counts(run), [0, 0, 6]);
});

test('очередь уступает текущему шагу агента, а ожидание ответа оставляет агента у стола', () => {
  const { pipeline, run } = fixture();
  const read = () => agentActivities(agents, pipeline, run);
  run.steps.developer!.agent = 'analyst';
  run.steps.analyst!.status = 'in_progress';
  assert.equal(read().get('analyst')?.kind, 'work');
  assert.equal(read().get('developer')?.kind, 'rest');
  assert.equal(read().get('architect')?.atDesk, false);

  run.steps.analyst!.status = 'waiting';
  run.steps.analyst!.clarifications = [{ id: 'question', questions: ['Что проверить?'], answers: null }];
  assert.deepEqual(read().get('analyst'), { kind: 'wait', text: 'ждёт ответов', atDesk: true });

  run.control = 'cancelled';
  assert.equal([...read().values()].every(({ kind }) => kind === 'rest'), true);
});
