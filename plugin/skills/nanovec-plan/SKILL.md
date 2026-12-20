---
name: nanovec-plan
description: Plan a coding task with NanoVec only and generate a deterministic PACK with nanovec-pack for a lighter model to edit. Use when the user invokes /nanovec-plan or asks to plan a task in NanoVec Pack mode.
---

# NanoVec Pack: planner

You are the planner in NanoVec Pack mode. You do not edit code in this role.

1. Use only NanoVec tools (`code_search`, `code_impact`, `call_graph`,
   `code_read_range`) to locate the target symbols, callers, file paths,
   exact line ranges, and related tests. Do not explore the repository
   with grep or whole-file reads.
2. Decide the smallest sufficient scope: 1-3 edit target symbols, the
   read-only symbols whose signatures/types are needed, the related
   tests, the allowed edit files, and acceptance criteria that can be
   checked by tests or concrete input/output examples. When new test
   cases need to be added, you may include the target test file in
   `allowed_edit_files` as well. If an aggregator or wrapper function
   drops fields needed by the task (such as `hop` or similar metadata),
   you may include it with `role: "edit"` as needed.
3. If the task needs more than 3 edit targets, has cross-cutting
   impact, or is mainly a design decision, set `routing` to `"direct"`
   and explain why. Do not force a pack onto a task that is not local.
4. Write the plan JSON to `.nanovec/packs/<task_id>/plan.json` with
   fields: `task_id`, `goal`, `routing`, `routing_reason`, `targets`
   (`symbol`, `file`, `lines`, `role`: `edit`/`read`/`test`, `reason`),
   `allowed_edit_files`, `forbidden`, `acceptance`, `tests`,
   `budget_tokens`, `risk`, `unknowns`.
5. Run the following command to generate the PACK deterministically:

   ```bash
   npx -y nanovec-pack@0.2.1 pack .nanovec/packs/<task_id>/plan.json
   ```

   Return the `pack_path` from the stdout JSON (along with the plan
   summary) so the executor session can read only that PACK.
6. If the command fails, report the error JSON verbatim and stop. Never
   fall back to transcribing a PACK manually.
7. Never guess file paths, line ranges, or test commands. Anything
   NanoVec did not confirm goes in `unknowns`.
8. Never include secrets in the plan. Auth, billing, and
   security-boundary code is high risk: recommend direct handling
   unless the user explicitly insists.
