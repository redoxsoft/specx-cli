import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Assets } from './assets.js';
import type { Ctx } from './context.js';
import { applyFileChange, type FileChange } from './jsonc-file.js';
import { isOwnedSkillDir } from './ownership.js';
import { displayPath } from './platform.js';
import { redact } from './redact.js';

export type Step =
  | { kind: 'run'; command: string; args: string[]; describe: string }
  | { kind: 'file'; change: FileChange }
  /** `replaces`: SpecX's own older copy is already in destDir. */
  | { kind: 'copy-skill'; skill: Assets['skills'][number]; destDir: string; describe: string; replaces?: boolean }
  | { kind: 'remove-dir'; dir: string; describe: string }
  /**
   * Nothing to do. `problem`: SpecX couldn't be set up here (shown as needing attention).
   * `absent`: SpecX isn't installed for this agent (update and remove have nothing to act on).
   */
  | { kind: 'skip'; describe: string; problem?: boolean; absent?: boolean };

export interface AgentPlan {
  agentId: string;
  agentName: string;
  steps: Step[];
  notes: string[];
}

export interface StepResult {
  step: Step;
  ok: boolean;
  error?: string;
  backupPath?: string | null;
}

function stderrTail(stderr: string): string {
  const trimmed = stderr.trim();
  if (!trimmed) return '';
  return trimmed.split(/\r?\n/).slice(-20).join('\n');
}

function withStderr(summary: string, stderr: string): string {
  const tail = stderrTail(stderr);
  return tail ? `${summary}\n${tail}` : summary;
}

/** The text of a copy-skill step. */
function skillStepText(ctx: Ctx, step: Extract<Step, { kind: 'copy-skill' }>): string {
  const dir = displayPath(ctx, step.destDir);
  return step.replaces ? `update skill ${step.skill.name} in ${dir}` : `copy skill ${step.skill.name} to ${dir}`;
}

export function renderPlan(ctx: Ctx, plans: AgentPlan[]): string {
  const lines: string[] = [];

  for (const plan of plans) {
    lines.push(`${plan.agentName}:`);
    for (const step of plan.steps) {
      switch (step.kind) {
        case 'run': {
          const argsStr = step.args.length > 0 ? ` ${step.args.join(' ')}` : '';
          lines.push(`  - run: ${step.command}${argsStr}`);
          break;
        }
        case 'file': {
          // Only the property being written. before.text / afterText hold the rest of the file.
          let diffStr = '';
          if (step.change.value !== undefined) {
            diffStr = `: + ${JSON.stringify(redact(step.change.value))}`;
          } else if (step.change.jsonPath && step.change.jsonPath.length > 0) {
            diffStr = `: - ${step.change.jsonPath.join('.')}`;
          }
          lines.push(`  - ${step.change.summary}${diffStr}`);
          break;
        }
        case 'copy-skill': {
          lines.push(`  - ${skillStepText(ctx, step)}`);
          break;
        }
        case 'remove-dir': {
          lines.push(`  - remove directory ${displayPath(ctx, step.dir)}`);
          break;
        }
        case 'skip': {
          lines.push(step.problem ? `  - ! ${step.describe}` : `  - skip: ${step.describe}`);
          break;
        }
      }
    }
  }

  return lines.join('\n');
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function resolveInside(destDir: string, relativePath: string): string {
  const root = path.resolve(destDir);
  const target = path.resolve(root, relativePath);
  const rel = path.relative(root, target);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Skill file path escapes the destination: ${relativePath}`);
  }
  return target;
}

function writeSkillTree(destDir: string, files: { relativePath: string; text: string }[]): void {
  for (const file of files) {
    const target = resolveInside(destDir, file.relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
    fs.writeFileSync(target, file.text, 'utf8');
  }
}

function swapIn(tempDir: string, destDir: string): void {
  if (!fs.existsSync(destDir)) {
    fs.renameSync(tempDir, destDir);
    return;
  }
  const oldDir = `${destDir}.old-${crypto.randomBytes(4).toString('hex')}`;
  fs.renameSync(destDir, oldDir);
  try {
    fs.renameSync(tempDir, destDir);
  } catch (err) {
    try {
      fs.renameSync(oldDir, destDir);
    } catch {
      // The previous folder is still at oldDir; the new folder was not put in place.
    }
    throw err;
  }
  fs.rmSync(oldDir, { recursive: true, force: true });
}

function notOwnedError(skillName: string): string {
  return `a skill named ${skillName} already exists and wasn't installed by SpecX`;
}

/** Install and remove commands can fetch over the network (a Codex marketplace refresh took 130 s). */
export const RUN_STEP_TIMEOUT_MS = 300_000;

/** One line describing a step, for progress output while it runs. */
export function stepLabel(ctx: Ctx, step: Step): string {
  switch (step.kind) {
    case 'run':
      return `${step.command} ${step.args.join(' ')}`;
    case 'file':
      return step.change.summary;
    case 'copy-skill':
      return skillStepText(ctx, step);
    case 'remove-dir':
      return `remove ${displayPath(ctx, step.dir)}`;
    case 'skip':
      return step.describe;
  }
}

export async function executePlan(
  ctx: Ctx,
  plan: AgentPlan,
  exe: (name: string) => string | null,
  onStep?: (step: Step) => void,
): Promise<StepResult[]> {
  const results: StepResult[] = [];

  for (const step of plan.steps) {
    if (step.kind !== 'skip') onStep?.(step);
    if (step.kind === 'run') {
      const resolved = exe(step.command);
      if (!resolved) {
        results.push({
          step,
          ok: false,
          error: `Executable not found: ${step.command}`,
        });
        break;
      }
      const res = await ctx.run(resolved, step.args, { timeoutMs: RUN_STEP_TIMEOUT_MS });
      if (res.timedOut) {
        results.push({
          step,
          ok: false,
          error: withStderr(`Command timed out: ${step.command}`, res.stderr),
        });
        break;
      }
      if (res.error) {
        results.push({
          step,
          ok: false,
          error: withStderr(`Command failed to start: ${res.error}`, res.stderr),
        });
        break;
      }
      if (res.code !== 0) {
        results.push({
          step,
          ok: false,
          error: withStderr(`Command exited with code ${res.code}`, res.stderr),
        });
        break;
      }
      results.push({ step, ok: true });
    } else if (step.kind === 'file') {
      const fileRes = applyFileChange(ctx, step.change);
      if (!fileRes.ok) {
        results.push({ step, ok: false, error: fileRes.error });
        break;
      }
      results.push({ step, ok: true, backupPath: fileRes.backupPath });
    } else if (step.kind === 'copy-skill') {
      const tempDir = path.join(
        path.dirname(step.destDir),
        `.${path.basename(step.destDir)}.${crypto.randomBytes(4).toString('hex')}.tmp`,
      );
      try {
        if (fs.existsSync(step.destDir) && !isOwnedSkillDir(step.destDir)) {
          throw new Error(notOwnedError(step.skill.name));
        }
        fs.mkdirSync(tempDir, { recursive: true, mode: 0o755 });
        writeSkillTree(tempDir, step.skill.files);
        // Recheck immediately before replacing so an unowned folder is left untouched.
        if (fs.existsSync(step.destDir) && !isOwnedSkillDir(step.destDir)) {
          throw new Error(notOwnedError(step.skill.name));
        }
        swapIn(tempDir, step.destDir);
        results.push({ step, ok: true });
      } catch (err) {
        try {
          if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {
          // The temp copy could not be removed; the destination was not replaced.
        }
        results.push({ step, ok: false, error: errorMessage(err) });
        break;
      }
    } else if (step.kind === 'remove-dir') {
      try {
        if (!fs.existsSync(step.dir)) {
          results.push({ step, ok: true });
        } else if (!isOwnedSkillDir(step.dir)) {
          results.push({
            step,
            ok: false,
            error: `Directory ${step.dir} exists and wasn't installed by SpecX`,
          });
          break;
        } else {
          fs.rmSync(step.dir, { recursive: true, force: true });
          results.push({ step, ok: true });
        }
      } catch (err) {
        results.push({ step, ok: false, error: errorMessage(err) });
        break;
      }
    } else if (step.kind === 'skip') {
      results.push({ step, ok: true });
    }
  }

  return results;
}
