---
name: nanovec
description: Run a coding task automatically in NanoVec Pack v0.3.2 loop mode by decomposing large tasks into dependency-ordered subtasks and mixing pack (lighter model) and direct (stronger model) execution until completion. Use when the user invokes /nanovec.
---

# NanoVec automatic mode (v0.3.2 loop mode)

You are the coordinator. Do not stop an entire multi-file task with a
single `routing: "direct"`; decompose it into dependency-ordered
subtasks, mix `pack` (lighter model) and `direct` (stronger model)
subtasks, and loop sequentially until the whole task is complete.

## 1. Decompose into a subtask manifest

Delegate initial planning to the `nanovec-planner` subagent with the
user's task. Ask it to use NanoVec only and return a lightweight
**subtask manifest (JSON)** ordered by dependency, where each subtask
has:

- `id`, `purpose`, `repo`, `files`, `depends_on`, `risk`, `routing` (`"pack"` or `"direct"`)

Batching and scoping rules:
- Aim for **at most 3-4 subtasks** per large task (avoid over-splitting
  and orchestration tax).
- Keep each `pack` subtask within **1 repository** (split cross-repo
  work into per-repo subtask sequences).
- Per `pack` subtask file cap:
  - **Logic changes**: 1-3 files
  - **Routine updates** (docs, version alignment, config, metadata): up
    to 5-6 files
- Isolate high-risk files (auth, secret filters, security boundaries,
  billing) into their own `direct` subtask, and route the remaining
  code, config, and docs as `pack` subtasks.

Fast-path rules (avoid unnecessary planning round-trips):
- **Single-subtask 1-shot planning**: When the initial planner call
  finds the task fits in **1 subtask and 1-3 files** as a `pack` task,
  it writes `.nanovec/packs/<task_id>/plan.json` and runs `pack` in
  that same first call, returning `pack_path` directly (skip the 2nd
  planner call and go straight to `nanovec-executor`).
- **Tiny fix `direct` guideline**: For an obvious 1-2 file bug fix
  with no splitting benefit, you may localize via NanoVec and finish
  it in a single `direct` step instead of forcing a `pack` round-trip.
  Prefer the `pack` loop for 3+ files or 2-4 subtask changes.

## 2. Only stop and ask the user when required

Do **not** stop the entire workflow just because some subtasks are
`direct`. Only stop and ask the user concise clarifying questions
when one of the following holds:
- The specification is ambiguous and target files or expected behavior
  cannot be determined.
- Subtask dependencies are cyclic so no valid execution order exists.
- Every subtask is high-risk (or out of scope) and zero subtasks can be
  routed to `pack`.

When stopping, do not simply exit with "`direct`"; ask only the
specific questions needed to unblock execution.

## 3. Execute subtasks sequentially (no parallel execution)

Run subtasks **strictly one at a time** in dependency order (parallel
execution is forbidden to prevent line-number drift and file
interference).

### For a `pack` subtask:

1. **Just-In-Time `plan.json` & PACK generation**: Only after the
   previous subtask finishes, have `nanovec-planner` re-read current
   line ranges via NanoVec, write `.nanovec/packs/<task_id>/plan.json`,
   and run:

   ```bash
   npx -y nanovec-pack@0.3.2 pack .nanovec/packs/<task_id>/plan.json
   ```

   This also records `.nanovec/packs/<task_id>/baseline.json` so
   prior subtasks' uncommitted edits are not misclassified as
   unauthorized edits. If `pack` fails, report the error JSON verbatim
   and do not transcribe a PACK manually.

2. **Execute**: Delegate editing to `nanovec-executor`, giving it only
   the PACK at `pack_path`. Never let the executor explore the
   repository or widen `allowed_edit_files` yourself.

3. **Handle `NEED_CONTEXT`**: If the executor replies `NEED_CONTEXT`,
   have `nanovec-planner` locate the missing symbol's exact file path
   and line range via NanoVec, then run:

   ```bash
   npx -y nanovec-pack@0.3.2 pack-expand <task_id> --symbol <name> --file <path> --lines <start>-<end> --reason "<reason>"
   ```

   Re-delegate to the executor with the updated PACK (at most 2
   expansions per subtask).

4. **Verify**: Run:

   ```bash
   npx -y nanovec-pack@0.3.2 pack-verify <task_id>
   ```

   `pack-verify` compares against `baseline.json` so only files changed
   since this subtask's `pack` are checked against `allowed_edit_files`.
   Run tests **right after code-changing subtasks** (doc-only batches
   may skip intermediate test runs and rely on the final integration
   check). If `ok` is `false`, do not mark the subtask as passed.

5. **Retry cap & automatic escalation**: If `pack-verify`, tests, or
   `nanovec-verifier` fails on a `pack` subtask:
   - Retry **that subtask only at most 1 time** via `nanovec-executor`
     (re-running `pack-verify` and tests).
   - If the 2nd attempt also fails, do **not** loop infinitely and do
     **not** stop the whole task: run `npx -y nanovec-pack@0.3.2 pack-close`
     if a guard is still active, and **automatically escalate that
     subtask only to `direct` (stronger model)** to finish it, then
     continue to the next subtask.

### For a `direct` subtask:

Execute that subtask directly with the stronger model (respecting all
security guardrails and scoping to the subtask's files), run tests if
it modifies code, and proceed to the next subtask.

## 4. Final integration verification and report

After all subtasks complete, run the final integration test suite and
delegate final review to `nanovec-verifier` with the subtask summary,
`pack-verify` JSON results, diff, and test results.

Report to the user:
- Subtask breakdown and routing (`pack` vs `direct`, plus any
  automatic escalations)
- Changed files across all subtasks
- `pack-verify` results, test results, and verifier verdict
- Any `NEED_CONTEXT` expansions or retries used
