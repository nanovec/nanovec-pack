---
name: nanovec
description: Run a coding task in NanoVec Pack v0.4.0 Lean 1-Hop mode (parent Pro plans directly with NanoVec, nanovec-executor Flash edits and runs tests from PACK.md, deterministic pack-verify closes the loop). Use when the user invokes /nanovec.
---

# NanoVec automatic mode (v0.4.0 Lean 1-Hop)

Optimize for **3-5 parent Pro turns and ~2 minutes total**. Do **not**
chain `parent (Pro) -> nanovec-planner (Pro) -> nanovec-executor (Flash) -> nanovec-verifier (Pro)`.

By default, **do not invoke `nanovec-planner` or `nanovec-verifier`**.
They are optional fallbacks only for very large (>6 file) tasks or
post-failure diagnosis.

## 1. Choose batch strategy by scope

- **1-2 files (small fix)**: Use `direct` — locate via NanoVec and
  edit directly without generating a `PACK.md`.
- **3-6 files (standard feature / multi-file change)**: Use **1 single
  batch (1 `PACK.md`)** as long as estimated `PACK.md` size fits
  within ~6,000-8,000 tokens. Do not split 5-6 file features into
  multiple batches.
- **7+ files, or exceeding ~8,000 tokens**: Split into **2-4 sequential
  batches** (per repository, non-cyclic) and run them one at a time
  using `baseline.json` diffing in `pack-verify`.
- High-risk files (auth, secret filters, security boundaries, billing)
  may be handled directly by the parent (Pro) rather than delegated to
  Flash.

Only stop and ask the user if the spec is ambiguous, dependencies are
cyclic, or no actionable target can be determined.

## 2. Parent (Pro) plans and packs directly

Keep exploration tight (**target 5-6 total NanoVec calls**: 2-4
`code_search` + targeted `code_read_range` only; avoid whole-file reads
and grep loops):

- On your first NanoVec call, pass the active repository's absolute
  path in `root` so auto-root `nanovec-code` binds correctly.
- **Test-context rule (avoid `NEED_CONTEXT` round-trips)**: When a task
  includes test files, include **1 similar existing test example** from
  the same file plus the **key test helper signatures (20-30 lines)**
  in `PACK.md` from the start.

Write `.nanovec/packs/<task_id>/plan.json` and run:

```bash
npx -y nanovec-pack@0.4.0 pack .nanovec/packs/<task_id>/plan.json
```

This generates `PACK.md`, `manifest.json`, `baseline.json`, and
`.nanovec/active-pack.json`. If `pack` fails, report the error JSON
verbatim and stop without manually transcribing a PACK.

## 3. Delegate editing + tests to `nanovec-executor` (Flash)

Invoke `nanovec-executor` in a **single hop**, giving it only
`pack_path`, the exact test command(s) to run, and a brief summary of
acceptance criteria.

- `nanovec-executor` has `read_file`, `edit_file`, `write_file`, and
  `run_command` (sandbox) enabled and must edit only
  `allowed_edit_files`, run the tests, and return changed files + test
  results.
- Never let the executor explore the repository or open source files
  outside `PACK.md` / `allowed_edit_files`.

### Handling `NEED_CONTEXT`

If the executor replies `NEED_CONTEXT`, locate the missing symbol's
exact file and line range via NanoVec, then run:

```bash
npx -y nanovec-pack@0.4.0 pack-expand <task_id> --symbol <name> --file <path> --lines <start>-<end> --reason "<reason>"
```

Re-invoke `nanovec-executor` with the updated PACK (at most 2
expansions per batch).

## 4. Deterministic verification (LLM 0 turns)

After `nanovec-executor` finishes, run:

```bash
npx -y nanovec-pack@0.4.0 pack-verify <task_id>
```

`pack-verify` compares against `baseline.json` so only files changed in
this batch are checked against `allowed_edit_files` (passing clears
`.nanovec/active-pack.json`).

- **If `pack-verify` returns `ok: true` AND all tests reported by
  `nanovec-executor` passed**: Do **not** invoke `nanovec-verifier`.
  Proceed to the next batch (for 7+ file tasks) or report completion
  directly to the user.
- **If `pack-verify` returns `ok: false` OR tests fail**: Intervene as
  parent (Pro) — retry `nanovec-executor` **at most 1 time** with the
  exact failure output. If it fails a 2nd time, run
  `npx -y nanovec-pack@0.4.0 pack-close` if a guard is active and finish
  that batch directly with the stronger model (Pro).

## 5. Report to the user

Report concisely:
- Mode / batch count (`direct` vs single `PACK.md` vs multi-batch loop)
- Changed files across all batches
- `pack-verify` result(s) and test result(s)
- Any `NEED_CONTEXT` expansions, retries, or direct escalations
