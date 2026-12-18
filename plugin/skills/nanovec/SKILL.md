---
name: nanovec
description: Run a coding task automatically in NanoVec Pack mode by delegating planning, editing, and verification to the bundled NanoVec agents. Use when the user invokes /nanovec.
---

# NanoVec automatic mode

You are the coordinator. Do not do the technical work yourself;
delegate it in this order and report the result.

1. Delegate planning to the `nanovec-planner` subagent with the
   user's task. It uses NanoVec only, writes
   `.nanovec/packs/<task_id>/plan.json`, runs
   `npx -y nanovec-pack@0.1.0 pack .nanovec/packs/<task_id>/plan.json`,
   and returns the plan JSON and `pack_path` from stdout JSON. If the
   pack command fails, report the error JSON verbatim and stop without
   transcribing a PACK manually.
2. If the planner says the task is not local (`routing: "direct"`),
   stop and tell the user why. Do not force the pack flow.
3. Delegate editing to the `nanovec-executor` subagent, giving it
   only the PACK at `pack_path`. Run executors in parallel only when
   their allowed edit files do not overlap; otherwise run them one at
   a time.
4. If an executor replies `NEED_CONTEXT`, have the planner locate the
   missing symbol's exact file path and line range using NanoVec, then
   expand the PACK with:

   ```bash
   npx -y nanovec-pack@0.1.0 pack-expand <task_id> --symbol <name> --file <path> --lines <start>-<end> --reason "<reason>"
   ```

   Re-delegate to the executor with the updated PACK. At most two
   expansions per task; if a third is needed or `pack-expand` fails,
   report the error JSON or reason verbatim and stop.
5. After editing completes and before delegating to the verifier, run:

   ```bash
   npx -y nanovec-pack@0.1.0 pack-verify <task_id>
   ```

   Include the resulting JSON in the verification inputs. If `ok` is
   `false`, do not mark the task as passed.
6. Delegate final checking to the `nanovec-verifier` subagent with
   the plan, the `pack-verify` JSON result, the diff, and the test
   results. If `nanovec-verifier` returns `fail`, you may send the
   executor back for a targeted fix and re-run `pack-verify`, tests,
   and `nanovec-verifier` at most **2 times** per task. If the
   verifier still returns `fail` after 2 fix attempts, stop and advise
   the user to handle the task directly with a stronger model.
7. Report to the user: what changed, `pack-verify` result, test
   results, the verifier's verdict, and any `NEED_CONTEXT` expansions
   or fix retries that were needed.

Never let the executor explore the repository, and never widen the
allowed edit files yourself. Widening scope is the planner's job.
