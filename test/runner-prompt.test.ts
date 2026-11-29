import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPrompt } from '../src/runner/prompt.js';
import type { JobOffer } from '../src/runner/types.js';

/** Contracts §J. Placeholders are filled by the test, not by the runner. */
const CONTRACT_PROMPT = `You are running unattended from SpecX runner "{runnerName}". Nobody can answer questions or approve anything during this run. Never wait for user input. If a task needs information you don't have, record the question with task_run_record, do not call pipeline_iterator_next, and end your turn.

Use SpecX to run pipeline "{pipelineName}" ({pipelineId}) in workspace {workspaceId} with inputs {inputsSummary} for agent {runnerId}. SpecX's tools can take a few seconds to appear after you start: if you don't see them, wait 5 seconds and look again, for up to 30 seconds, before you decide they're missing. Start by calling pipeline_iterator_create with {"workspaceId":"{workspaceId}","pipelineId":"{pipelineId}","runnerId":"{runnerId}"}. Don't pass inputs; SpecX already has them. If pipeline_iterator_create has no runnerId parameter, stop and say that this SpecX server doesn't support runners; never pass the agent id as workerId or any other field. Then call pipeline_iterator_next until the iterator is exhausted. Do not pause between tasks or ask for confirmation.`;

function inputsSummary(inputs: Record<string, unknown>): string {
  const json = JSON.stringify(inputs);
  if (json.length <= 500) return json;
  return `the inputs named ${Object.keys(inputs).join(', ')}`;
}

function contractPrompt(offer: JobOffer, runnerName: string): string {
  const summary = inputsSummary(offer.inputs);
  let prompt = CONTRACT_PROMPT
    .replaceAll('{runnerName}', runnerName)
    .replaceAll('{pipelineName}', offer.pipeline.name)
    .replaceAll('{pipelineId}', offer.pipeline.id)
    .replaceAll('{workspaceId}', offer.workspace.id)
    .replaceAll('{inputsSummary}', summary)
    .replaceAll('{runnerId}', offer.runnerId);
  if (typeof offer.instructions === 'string' && offer.instructions.length > 0) {
    prompt += `\n\nAdditional instructions for this run:\n${offer.instructions}`;
  }
  return prompt;
}

function offer(overrides: Partial<JobOffer> = {}): JobOffer {
  return {
    jobId: 'job-1',
    runnerId: 'runner-1',
    title: 'Release',
    workspace: { id: 'ws-1' },
    pipeline: { id: 'pipe-1', name: 'Release pipeline' },
    inputs: { branch: 'main', retry: false },
    instructions: null,
    runsUrl: 'https://specx.example/runs/1',
    ...overrides,
  };
}

test('runner prompt: preamble, runnerId call, and the no-runnerId sentence match contracts §J', () => {
  const job = offer();
  const prompt = buildPrompt(job, 'dev-box');
  const expected = contractPrompt(job, 'dev-box');

  assert.equal(prompt, expected);
  assert.match(prompt, /You are running unattended from SpecX runner "dev-box"/);
  assert.match(
    prompt,
    /pipeline_iterator_create with \{"workspaceId":"ws-1","pipelineId":"pipe-1","runnerId":"runner-1"\}/,
  );
  assert.match(
    prompt,
    /If pipeline_iterator_create has no runnerId parameter, stop and say that this SpecX server doesn't support runners; never pass the agent id as workerId or any other field\./,
  );
  assert.equal(prompt.includes('Additional instructions'), false);
});

test('runner prompt: instructions paragraph is added only when instructions are non-empty', () => {
  const runnerName = 'dev-box';
  const absent: Array<string | null> = [null, ''];
  for (const instructions of absent) {
    const job = offer({ instructions });
    const prompt = buildPrompt(job, runnerName);
    assert.equal(prompt, contractPrompt(job, runnerName));
    assert.equal(prompt.includes('Additional instructions'), false);
  }

  for (const instructions of ['Ship it.\nDo not push.', ' ']) {
    const job = offer({ instructions });
    const prompt = buildPrompt(job, runnerName);
    assert.equal(prompt, contractPrompt(job, runnerName));
    assert.ok(prompt.endsWith(`\n\nAdditional instructions for this run:\n${instructions}`));
  }
});

test('runner prompt: inputs summary is JSON at 500 characters and input names above that', () => {
  const empty = JSON.stringify({ k: '' });
  assert.equal(empty, '{"k":""}');

  const atLimit = { k: 'x'.repeat(500 - empty.length) };
  const over = { k: 'y'.repeat(501 - empty.length) };
  assert.equal(JSON.stringify(atLimit).length, 500);
  assert.equal(JSON.stringify(over).length, 501);

  const named = { alpha: 'a'.repeat(300), beta: 'b'.repeat(300) };
  assert.ok(JSON.stringify(named).length > 500);

  for (const inputs of [atLimit, over, named]) {
    const job = offer({ inputs });
    assert.equal(buildPrompt(job, 'dev-box'), contractPrompt(job, 'dev-box'));
  }

  assert.match(buildPrompt(offer({ inputs: atLimit }), 'dev-box'), /with inputs \{"k":"x+/);
  assert.match(buildPrompt(offer({ inputs: over }), 'dev-box'), /with inputs the inputs named k for agent runner-1/);
  assert.match(
    buildPrompt(offer({ inputs: named }), 'dev-box'),
    /with inputs the inputs named alpha, beta for agent runner-1/,
  );
});
