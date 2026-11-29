import type { JobOffer } from './types.js';

export function buildPrompt(offer: JobOffer, runnerName: string): string {
  const inputs = offer.inputs ?? {};
  const inputsJson = JSON.stringify(inputs);
  const inputsSummary =
    inputsJson.length <= 500
      ? inputsJson
      : 'the inputs named ' + Object.keys(inputs).join(', ');

  const createPayload = JSON.stringify({
    workspaceId: offer.workspace.id,
    pipelineId: offer.pipeline.id,
    runnerId: offer.runnerId,
  });

  const p1 = `You are running unattended from SpecX runner "${runnerName}". Nobody can answer questions or approve anything during this run. Never wait for user input. If a task needs information you don't have, record the question with task_run_record, do not call pipeline_iterator_next, and end your turn.`;

  const p2 = `Use SpecX to run pipeline "${offer.pipeline.name}" (${offer.pipeline.id}) in workspace ${offer.workspace.id} with inputs ${inputsSummary} for agent ${offer.runnerId}. SpecX's tools can take a few seconds to appear after you start: if you don't see them, wait 5 seconds and look again, for up to 30 seconds, before you decide they're missing. Start by calling pipeline_iterator_create with ${createPayload}. Don't pass inputs; SpecX already has them. If pipeline_iterator_create has no runnerId parameter, stop and say that this SpecX server doesn't support runners; never pass the agent id as workerId or any other field. Then call pipeline_iterator_next until the iterator is exhausted. Do not pause between tasks or ask for confirmation.`;

  let prompt = `${p1}\n\n${p2}`;

  // Non-empty means the string itself, not a trimmed copy. The text is appended unchanged.
  if (typeof offer.instructions === 'string' && offer.instructions.length > 0) {
    prompt += `\n\nAdditional instructions for this run:\n${offer.instructions}`;
  }

  return prompt;
}
