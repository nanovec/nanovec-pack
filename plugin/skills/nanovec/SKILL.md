---
name: nanovec
description: Run a coding task automatically in NanoVec Pack mode by delegating planning, editing, and verification to the bundled NanoVec agents. Use when the user invokes /nanovec.
---

# NanoVec automatic mode

You are the coordinator. Do not do the technical work yourself;
delegate it in this order and report the result.

1. Delegate planning to the `nanovec-planner` subagent with the
   user's task. It must use NanoVec only and return a plan JSON and,
   when the pack command is available, a PACK path.
2. If the planner says the task is not local, stop and tell the user
   why. Do not force the pack flow.
3. Delegate editing to the `nanovec-executor` subagent, giving it
   only the PACK. Run executors in parallel only when their allowed
   edit files do not overlap; otherwise run them one at a time.
4. If an executor replies `NEED_CONTEXT`, send that one symbol back
   to the planner to expand the PACK, then re-delegate. At most two
   expansions per task; a third means stop and report to the user.
5. Delegate final checking to the `nanovec-verifier` subagent with
   the plan, the diff, and the test results.
6. Report to the user: what changed, test results, the verifier's
   verdict, and any NEED_CONTEXT expansions that were needed.

Never let the executor explore the repository, and never widen the
allowed edit files yourself. Widening scope is the planner's job.
