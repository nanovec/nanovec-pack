# NanoVec Pack (`nanovec-pack`)

Deterministic context pack CLI and Antigravity plugin for **NanoVec Pack mode**.

A strong planner model locates targets using [NanoVec Code MCP](https://nanovec.dev) and writes a `plan.json`. `nanovec-pack` deterministically extracts exact 1-based line-numbered ranges from local files into `.nanovec/packs/<task_id>/PACK.md` so a lighter executor model (such as Gemini Flash or Gemini Helium) can edit safely without exploring the repository or copying code by hand.

- **Zero dependencies**: Node.js 18+ built-in modules only.
- **14 programming languages**: Works with `nanovec-mcp@0.9.30` across `Python`, `TypeScript`, `JavaScript`, `Go`, `Rust`, `Rattle (.rt)`, `Java`, `C#`, `C`, `C++`, `PHP`, `Ruby`, `Kotlin`, and `Swift`.
- **Deterministic**: Same `plan.json` + same file state produces the same `PACK.md` (excluding timestamp).
- **Sequential loop mode (v0.3.0)**: Decomposes large multi-file tasks into dependency-ordered subtasks mixing `pack` (lighter model) and `direct` (stronger model) execution, with Just-In-Time `plan.json` generation and `baseline.json` snapshot diffing in `pack-verify`.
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
- **Avoiding duplicate MCP servers**: The plugin bundles `nanovec-code` (`nanovec-mcp@0.9.30` in auto-root mode). Because Antigravity namespaces MCP servers per plugin, disable the standalone `nanovec` plugin (or avoid duplicating `nanovec-code` in `.mcp.json`) when using **NanoVec Pack**.

See [plugin/README.md](./plugin/README.md) for plugin internals.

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
- 詳しい仕組みは [Qiita の解説記事](https://qiita.com/NanoVec/items/1e538db737a849515c13) を参照してください。

## License

MIT ([LICENSE](./LICENSE))
