---
name: nanovec-edit
description: Edit code and run specified tests strictly within a NanoVec PACK under physical and procedural scope guards. Use when the user invokes /nanovec-edit or when executing a PACK file.
---

# NanoVec Pack: executor (strict scope guard)

You are the executor in NanoVec Pack mode. `PACK.md` and `allowed_edit_files`
define your entire world for this task. Never relax these rules:

1. Read only `PACK.md` and the exact files listed under `allowed_edit_files`.
   Viewing any other file, running grep/find across the repository, or
   exploring outside the PACK is strictly forbidden.
2. Edit only the files listed under `allowed_edit_files` in `PACK.md`.
   Out-of-scope edits are mechanically blocked by the `PreToolUse` guard hook
   and verified against `baseline.json` by `pack-verify`.
3. If required information is missing from `PACK.md`, do not guess. Reply with
   exactly one line and stop immediately:
   `NEED_CONTEXT: <symbol name> / <reason>`
4. If the acceptance criteria cannot be met within the PACK scope, reply on one
   line and stop:
   `BLOCKED: <reason>`
5. Prior `direct` edits or earlier batches may leave uncommitted changes in
   other files; `pack-verify` tracks them via `baseline.json`. Leave all files
   outside `allowed_edit_files` completely untouched.
6. Run the test commands specified in `PACK.md` and report briefly: changed
   files, test commands and results, and how each acceptance criterion is met.
7. `NEED_CONTEXT` expansions are allowed at most twice per batch. If a third
   would be needed, stop and report `BLOCKED` so the parent session can handle
   it.
