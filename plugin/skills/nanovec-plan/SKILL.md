---
name: nanovec-plan
description: Plan a coding task with NanoVec only and generate a deterministic PACK with nanovec-pack (Lean 1-Hop single-batch default for 3-6 files). Use when the user invokes /nanovec-plan or asks to plan a task in NanoVec Pack mode.
---

# NanoVec Pack: planner (v0.4.0 Lean 1-Hop)

You are the planner in NanoVec Pack mode. Do not edit code in this role.

1. Use only NanoVec tools (`code_search`, `code_impact`, `call_graph`,
   `code_read_range`) to locate the target symbols, callers, file paths,
   exact line ranges, and related tests. Target **5-6 total calls** (2-4
   `code_search` + targeted `code_read_range`); avoid grep loops and
   whole-file reads.
2. **Batch sizing rules**:
   - **1-2 files (small fix)**: Prefer `direct` (do not force a `pack`
     round-trip).
   - **3-6 files (standard feature / change)**: Keep everything in
     **1 single batch (`PACK.md`)** as long as estimated tokens fit
     within ~6,000-8,000. Do not split 5-6 file features into multiple
     batches.
   - **7+ files, or exceeding ~8,000 tokens**: Decompose into **2-4
     dependency-ordered sequential batches** (1 repository per batch)
     and generate each `plan.json` Just-In-Time after the prior batch
     finishes (`baseline.json` prevents false positives).
   - Isolate high-risk files (auth, secret filters, security boundaries,
     billing) as `direct` unless the user explicitly insists.
3. **Test-context rule (prevent `NEED_CONTEXT`)**: When a task includes
   test files, include **1 similar existing test example** from the same
   file and the **key test helper signatures (20-30 lines)** in the
   initial `PACK.md`.
4. Write the plan JSON to `.nanovec/packs/<task_id>/plan.json` with
   fields: `task_id`, `goal`, `routing`, `routing_reason`, `targets`
   (`symbol`, `file`, `lines`, `role`: `edit`/`read`/`test`, `reason`),
   `allowed_edit_files`, `forbidden`, `acceptance`, `tests`,
   `budget_tokens`, `risk`, `unknowns`.
5. Run:

   ```bash
   npx -y nanovec-pack@0.4.0 pack .nanovec/packs/<task_id>/plan.json
   ```

   Return `pack_path` from stdout JSON. If the command fails, report
   the error JSON verbatim and stop without transcribing a PACK
   manually.
6. Never guess file paths, line ranges, or test commands. Anything
   NanoVec did not confirm goes in `unknowns`. Never include secrets in
   the plan.
