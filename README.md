# NanoVec Pack (`nanovec-pack`)

Deterministic context pack CLI and Antigravity plugin for **NanoVec Pack mode**.

A strong planner model locates targets using [NanoVec Code MCP](https://nanovec.dev) and writes a `plan.json`. `nanovec-pack` deterministically extracts exact 1-based line-numbered ranges from local files into `.nanovec/packs/<task_id>/PACK.md` so a lighter executor model (such as Gemini Flash or Gemini Helium) can edit safely without exploring the repository or copying code by hand.

- **Zero dependencies**: Node.js 18+ built-in modules only.
- **14 programming languages**: Works with `nanovec-mcp@stable` across `Python`, `TypeScript`, `JavaScript`, `Go`, `Rust`, `Rattle (.rt)`, `Java`, `C#`, `C`, `C++`, `PHP`, `Ruby`, `Kotlin`, and `Swift`.
- **Deterministic**: Same `plan.json` + same file state produces the same `PACK.md` (excluding timestamp).
- **Asymmetric Lean 1-Hop mode (v0.4.x)**: Flagship parent models (Neon / Carbon) plan directly via NanoVec's sensor contract (`local_blind_spots` / `indexed_files_in_scope`), handle blind-spot or high-risk boundary files via `direct`, and delegate cohesive 3-6 file changes in 1 single `PACK.md` to a physically guarded `nanovec-executor` (Helium / Flash: write + sandbox test tools enabled, MCP & subagent tools disabled), closing with deterministic `pack-verify` (0 LLM verifier turns). Large 7+ file tasks scale to 2-4 sequential batches via `baseline.json`.
- **Fail-safe**: Blocks path traversal, symlink escapes, secret files (`.env`, keys, credentials), secret-like literals, budget overflows, and out-of-scope edits (`PreToolUse` hook + `pack-guard` / `pack-verify`).

## Quick Install (Antigravity Plugin — 1 Command)

Install the bundled **NanoVec Pack** plugin (`rules/`, `skills/`, `agents/`, `hooks.json`, `scripts/`, `mcp_config.json`) without cloning the repository:

```bash
# Global install (~/.gemini/config/plugins/nanovec-pack)
npx -y nanovec-pack@latest install

# Or workspace-only install (<project-root>/.agents/plugins/nanovec-pack)
npx -y nanovec-pack@latest install --workspace
```

Reload Antigravity, open **Customizations > Installed**, and enable **NanoVec Pack**. Then run `/nanovec` (full auto) or `/nanovec-plan` (plan + `PACK.md` only).

- **Windows note**: If PowerShell execution policy blocks `npx`, run the command in Command Prompt (`cmd`) or Git Bash.
- **Avoiding duplicate MCP servers**: The plugin bundles `nanovec-code` (`nanovec-mcp@stable` in auto-root mode). Because Antigravity namespaces MCP servers per plugin, disable the standalone `nanovec` plugin (or avoid duplicating `nanovec-code` in `.mcp.json`) when using **NanoVec Pack**.

See [plugin/README.md](./plugin/README.md) for plugin internals.

### Multi-Client Plugin Layout

The bundled `plugin/` directory uses a shared-core layout so Antigravity works out of the box while leaving clean extension points for future clients:

```text
plugin/
├── .antigravity-plugin/
│   └── plugin.json        # Antigravity manifest
├── rules/
│   └── AGENTS.md          # Shared planner/executor contract rules
├── skills/                # Shared /nanovec, /nanovec-plan, /nanovec-edit skills
├── agents/                # Subagent definitions (executor, planner, verifier)
├── hooks.json             # PreToolUse edit guard config
├── scripts/               # Hook scripts (pack-guard-hook.mjs)
├── mcp_config.json        # Bundled nanovec-code MCP config
└── assets/logo.png
```

- **Shared core**: `plugin/rules/AGENTS.md` and `plugin/skills/` hold the client-agnostic workflow and guard rules as a single source of truth.
- **Future client extension points**: Additional clients can add their own manifest or rule directories alongside `.antigravity-plugin/`—for example Claude Code (`.claude-plugin/`), Cursor (`.cursor-plugin/`), Codex, or Gemini CLI—referencing the shared `rules/AGENTS.md` and `skills/`.
- **Install compatibility**: `npx -y nanovec-pack@latest install` (and `--workspace`) copies the `plugin/` tree cleanly, so adding client-specific directories does not break existing Antigravity installations.

## CLI Usage

```bash
# 0. Install the Antigravity plugin (global or --workspace)
npx -y nanovec-pack@latest install [--workspace] [--root <dir>]

# 1. Generate PACK.md, manifest.json, baseline.json, and .nanovec/active-pack.json from plan.json
npx -y nanovec-pack@latest pack .nanovec/packs/<task_id>/plan.json [--root <dir>]

# 2. Expand an existing PACK on NEED_CONTEXT (up to 2 times per task)
npx -y nanovec-pack@latest pack-expand <task_id> \
  --symbol <name> --file <path> --lines <start>-<end> --reason "<reason>" [--root <dir>]

# 3. Pre-edit guard check against allowed_edit_files
npx -y nanovec-pack@latest pack-guard <task_id> --file <target_path> [--root <dir>] [--strict]

# 4. Verify files changed since baseline.json stay within allowed_edit_files (.nanovec/ ignored; clears active-pack.json on pass)
npx -y nanovec-pack@latest pack-verify <task_id> [--root <dir>]

# 5. Manually clear .nanovec/active-pack.json to exit Pack guard mode
npx -y nanovec-pack@latest pack-close [<task_id>] [--root <dir>]
```

### Exit Codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `2` | Usage error |
| `3` | Plan validation error (including `routing: "direct"`, invalid lines, unknown fields, duplicate/limit-exceeded expand) |
| `4` | Security error (path traversal, symlink escape, secret file, or secret-like content; values never printed) |
| `5` | Budget exceeded |
| `6` | `pack-verify` or `pack-guard` found a file outside `allowed_edit_files` |

## Benchmark: `BurntSushi/ripgrep` (2026-12-21)

- **Target repository**: `BurntSushi/ripgrep` (identical commit, prebuilt `target/` copied into 4 independent directories A/B/C/D).
- **Task**: Add new CLI flag `--exit-zero` / `--no-exit-zero` (default `false`; exit code `0` even with 0 matches, while preserving exit code `2` on errors). Target 5 files totaling **12,326 lines** (`crates/core/flags/defs.rs` 8,153 lines, `hiargs.rs` 1,658 lines, `lowargs.rs` 786 lines, `main.rs` 496 lines, `tests/misc.rs` 1,250 lines).
- **Verification**: Unit tests (`cargo test --bin rg test_exit_zero`) + integration tests (`cargo test --test integration exit_zero`) + manual code review of all 4 groups.

| Metric | A: Pro Direct (No PACK) | B: Helium Direct (No PACK) | C: PACK v0.3.1 (3-Batch) | D: PACK v0.4.0 (Lean 1-Hop) |
| --- | --- | --- | --- | --- |
| Parent Model | Gemini Pro (Medium) | Gemini Helium (Medium) | Gemini Pro (Medium) | Gemini Neon (Medium) |
| Subagents | None | None | Planner (Pro), Executor (Flash), Verifier (Pro) | Executor (Flash) only |
| Tests | Pass (118 flags + 4 integration) | Pass (1 unit + 3 integration; error exit-code-2 test omitted) | Pass (118 flags + 4 integration) | **Pass (1 unit + 4 integration, incl. exit-code-2 error test)** |
| Retries / `pack-expand` | 1 retry (`exit_zero_match` output prefix fix) | 0 retries | 0 test retries / 1 `pack-expand` (`tests/util.rs`) / `BLOCKED` fallback on default executor | **0 retries / 0 `pack-expand` / 0 `BLOCKED`** |
| Wall Clock Time | ~2m 03s (123s) | ~1m 01s (61s) | ~8m 36s (516s) | **~2m 31s (151s, -71% vs v0.3.1)** |
| Parent Turns | 10 turns | 8 turns | 16 turns (+ Pro Planner & Verifier) | **9 turns (7 core + 2 version checks), 0 Pro subagents** |
| Parent Source Lines Read | 1,301 lines (`read_file` x12, `Select-String` x4) | 340 lines (`read_file` x10, `Select-String` x3) | 972 lines (Planner: `code_search` x15, `code_read_range` x19) | **891 lines (`code_search` x8, `code_read_range` x12; 0 full-file reads, -31.5% vs A)** |
| Executor Context (`PACK.md`) | N/A | N/A | 3 packs + 1 v2 (~8,985 est. tokens total) | **1 pack (3,802 est. tokens, `omitted: []`)** |
| `pack-verify` Scope Guard | N/A | N/A | 3/3 `ok: true`, `outside: []` | **1/1 `ok: true`, `outside: []`** |
| Diff Size | 5 files, +99 lines | 5 files, +83 lines | 5 files, +85 lines | 5 files, +105 / -7 lines |

### Code Quality Review Findings

- **`defs.rs`**: Group D (Flash) placed `struct ExitZero` in exact alphabetical order (immediately before `FieldContextSeparator`) and accurately followed ripgrep's `\flag{no-exit-zero}` doc convention and 3 `parse_low_raw` unit tests.
- **`main.rs`**: All 4 groups are logically equivalent and preserve exit code `2` on errors (A/B/C used a minimal +2-line branch; D integrated it into the top condition).
- **`tests/misc.rs`**: Group B (Helium direct) was fastest (61s) but omitted the exit-code-2 error integration test. Group D (PACK v0.4.0 / Flash) implemented all 4 integration tests (`no_match`, `override`, `match`, `error`) using `cmd.assert_exit_code(...)` and passed on the first run.
- **When to use each mode**: For small 1-2 file fixes, `direct` is recommended. For cohesive 3-6 file changes, v0.4.0 Lean 1-Hop (single `PACK.md`) delegates implementation to Flash while `pack-verify` guarantees zero out-of-scope edits. For 7+ files, it automatically scales to a 2-4 batch sequential loop via `baseline.json`.

### Operational Guidance

- **Batch size guideline**: For large multi-file changes, split work into small-to-medium batches of **3–5 files per batch** to suppress Executor token-consumption spikes.
- **Model-switch cache-miss mitigation**: In long conversations, run `/compact` at phase boundaries before switching models mid-thread to reduce prompt cache misses.

## Local Development & Tests

```bash
npm test
agy plugin validate --strict plugin
```

See `plan.schema.json`, `PACK_TEMPLATE.md`, `examples/plan.example.json`, and `fixture/` for schema and sample inputs.

## 日本語サマリー

- `npx -y nanovec-pack@latest install` の 1 コマンドで Antigravity 用プラグイン一式を自動配置できます（`git clone` や手動コピー不要）。
- 強いモデルが NanoVec で対象を特定して書いた `plan.json` から、ローカル実ファイルの指定行を 1-based 行番号付きで正確に切り出し、`PACK.md` と `manifest.json` を生成するゼロ依存 CLI です。
- パス脱出・シンボリックリンク脱出・秘密ファイル（`.env`、鍵、認証情報）・秘密らしき本文・予算超過をエラーで安全に停止し、`PreToolUse` フック（`hooks.json`）＋ `pack-guard` / `pack-verify` で許可外ファイルの編集を防ぎます。
- **v0.4.0 実測ベンチマーク（`BurntSushi/ripgrep`・5ファイル計 12,326 行へ `--exit-zero` 追加）**: Lean 1-Hop（D群）は **~2分31秒（151秒、v0.3.1 比 -71%）**・**1 PACK（推定 3,802 トークン、`omitted: []`）**・**リトライ 0 / `pack-expand` 0 / `BLOCKED` 0**・`pack-verify` **1/1 `ok: true`** でエラー終了コード `2` を含む全テストに初回 1 発合格（親読み込み 891 行、A群比 -31.5%）。1〜2 ファイルの小修正は `direct`、3〜6 ファイルは単一 `PACK.md`、7 ファイル以上は `baseline.json` による 2〜4 バッチ逐次ループを推奨します。
- **運用ガイド（バッチサイズ）**: 大規模な複数ファイル変更では、Executor のトークン消費急増を抑えるため **1バッチ 3〜5 ファイル** の中小規模バッチに分割してください。
- **運用ガイド（モデル切替時のキャッシュミス対策）**: 長い会話スレッドでモデルを途中切替する場合は、フェーズ境界で `/compact` を実行することを推奨します。
- 詳しい仕組みは [Qiita の解説記事](https://qiita.com/NanoVec/items/1e538db737a849515c13) を参照してください。

## License

MIT ([LICENSE](./LICENSE))
