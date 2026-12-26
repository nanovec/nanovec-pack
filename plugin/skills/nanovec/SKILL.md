---
name: nanovec
description: Run a coding task in NanoVec Pack Lean 1-Hop mode using flagship sensor-contract routing (blind-spot & high-risk files handled directly by parent; 3-6 standard files delegated in 1 PACK.md to guarded nanovec-executor; deterministic pack-verify). Use when the user invokes /nanovec.
---

# NanoVec automatic mode (Lean 1-Hop: Flagship Sensor + Lightweight Guard)

Optimize for **3-5 parent turns and ~2 minutes total** with an asymmetric
split:
- **Parent flagship model (Neon / Carbon)**: locates targets via NanoVec's
  sensor contract, handles blind-spot / high-risk files directly (`direct`),
  and builds `PACK.md` for standard multi-file edits.
- **Lightweight executor (`nanovec-executor`, Helium / Flash)**: edits and runs
  tests strictly inside `PACK.md` under physical tool isolation + `PreToolUse`
  hook + `pack-verify`.

By default, **do not invoke `nanovec-planner` or `nanovec-verifier`**
(optional only for 7+ file tasks or failure diagnosis).

## 1. Sensor exploration & blind-spot contract (target 5-6 NanoVec calls)

- On your first NanoVec call, pass the active repository's absolute path in
  `root` so auto-root `nanovec-code` binds correctly.
- Explore concisely (**2-4 `code_search` + targeted `code_read_range`**; avoid
  broad grep loops and whole-file reads).
- **Sensor contract on `none_of_the_above`**:
  - If `code_search` returns `coverage_status: "none_of_the_above"`, check
    `local_blind_spots` and `indexed_files_in_scope`.
  - When `local_blind_spots` is empty **and** `indexed_files_in_scope > 0`,
    treat absence as confirmed and stop searching.
  - When `local_blind_spots` lists excluded files (for example,
    `local_blind_spots.secret_filtered` or other unindexed local files, or
    `indexed_files_in_scope === 0`), you may inspect **only those excluded
    files** directly with local tools.

## 2. 1-turn routing (`direct` vs single `PACK.md`)

- **Blind-spot & high-risk files -> immediate `direct`**: Any file returned in
  `local_blind_spots.secret_filtered` — plus authentication, billing,
  secret-filtering, and security-boundary files — must **not** be forced
  through NanoVec reads or placed into `PACK.md`. Handle those files directly
  in the parent flagship session (`direct`).
- **1-2 standard files (small fix)**: Use `direct` without generating
  `PACK.md`.
- **3-6 standard files (cohesive feature / change)**: Bundle all remaining
  standard files into **1 single `PACK.md` (1 batch)** when estimated size fits
  within ~6,000-8,000 tokens. Do not split 3-6 file changes into multiple
  batches.
- **7+ files, or exceeding ~8,000 tokens**: Split into **2-4 sequential
  small-to-medium batches of 3-5 files per batch** (1 repository per batch)
  to suppress Executor token-consumption spikes, and pack each batch
  Just-In-Time after the prior step finishes (`baseline.json` ignores prior
  uncommitted edits, including earlier `direct` edits).
- **Model-switch cache-miss mitigation**: In long conversations, run `/compact`
  at phase boundaries before switching models mid-thread to mitigate cache
  misses.

Only stop and ask the user when the spec is ambiguous, dependencies are cyclic,
or no actionable target can be determined.

## 3. Generate `PACK.md` (with test context upfront)

- **Test-context rule (prevent `NEED_CONTEXT`)**: When test files are in scope,
  include **1 similar existing test example** from the same file plus **key
  test helper signatures (20-30 lines)** in `PACK.md` from the start.

Write `.nanovec/packs/<task_id>/plan.json` and run:

```bash
npx -y nanovec-pack@0.4.11 pack .nanovec/packs/<task_id>/plan.json
```

This generates `PACK.md`, `manifest.json`, `baseline.json`, and
`.nanovec/active-pack.json`. If `pack` fails, report the error JSON verbatim
and stop without manually transcribing a PACK.

## 4. Delegate 1-hop to guarded `nanovec-executor` (Helium / Flash)

Call `invoke_subagent` with `TypeName: "nanovec-executor"` and `Model: "flash"`,
giving it only `pack_path`, the exact test command(s) to run, and a brief
summary of acceptance criteria.

Keep all lightweight executor guards strict (never relax them):
- `nanovec-executor` has `read_file`, `edit_file`, `write_file`, `run_command`
  (sandbox), and `manage_task` enabled, with MCP tools and subagent tools
  disabled.
- It must read only `PACK.md` and `allowed_edit_files`, edit only
  `allowed_edit_files`, never explore the repository, and reply on a single
  line `NEED_CONTEXT: <symbol> / <reason>` if context is missing.

### Handling `NEED_CONTEXT`

If `nanovec-executor` replies `NEED_CONTEXT`, locate the missing symbol's exact
file and line range via NanoVec, then run:

```bash
npx -y nanovec-pack@0.4.11 pack-expand <task_id> --symbol <name> --file <path> --lines <start>-<end> --reason "<reason>"
```

Re-delegate to `nanovec-executor` with the updated PACK (at most 2 expansions
per batch).

## 5. Deterministic verification (0 LLM verifier turns)

After `nanovec-executor` finishes, run:

```bash
npx -y nanovec-pack@0.4.11 pack-verify <task_id>
```

`pack-verify` compares against `baseline.json` so only files changed in this
batch are checked against `allowed_edit_files` (passing clears
`.nanovec/active-pack.json`).

- **If `pack-verify` returns `ok: true` AND all tests passed**: Do **not**
  invoke `nanovec-verifier`. Continue to the next batch (for 7+ file tasks) or
  report completion directly.
- **If `pack-verify` returns `ok: false` OR tests fail**: Retry
  `nanovec-executor` **at most 1 time** with the exact failure output. If the
  2nd attempt fails, run `npx -y nanovec-pack@0.4.11 pack-close` if a guard is
  active and finish that batch via parent `direct`.

## 6. Report to the user

Report concisely:
- Routing summary (`direct` files vs `PACK.md` batch count)
- Changed files across all steps
- `pack-verify` result(s) and test result(s)
- Any `NEED_CONTEXT` expansions, retries, or `direct` escalations
