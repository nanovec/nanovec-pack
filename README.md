# NanoVec Pack (`nanovec-pack`)

Deterministic context pack CLI and agent plugin for **NanoVec Pack mode**.

A strong planner model locates targets using [NanoVec Code MCP](https://nanovec.dev) and writes a `plan.json`. `nanovec-pack` deterministically extracts the exact line ranges from local files into `.nanovec/packs/<task_id>/PACK.md` so a lighter executor model can edit safely without exploring the repository or copying code by hand.

- **Zero dependencies**: Node.js 18+ built-in modules only.
- **Deterministic**: Same `plan.json` + same file state produces the same `PACK.md` (excluding timestamp).
- **Fail-safe**: Blocks path traversal, symlink escapes, secret files (`.env`, keys, credentials), secret-like literals, and budget overflows instead of silently dropping edit/test targets.

## Usage

```bash
# 1. Generate PACK.md and manifest.json from plan.json
npx -y nanovec-pack@0.1.0 pack .nanovec/packs/<task_id>/plan.json [--root <dir>]

# 2. Expand an existing PACK on NEED_CONTEXT (up to 2 times per task)
npx -y nanovec-pack@0.1.0 pack-expand <task_id> \
  --symbol <name> --file <path> --lines <start>-<end> --reason "<reason>" [--root <dir>]

# 3. Verify git changes stay within allowed_edit_files (.nanovec/ ignored)
npx -y nanovec-pack@0.1.0 pack-verify <task_id> [--root <dir>]
```

### Exit Codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `2` | Usage error |
| `3` | Plan validation error (including `routing: "direct"`, invalid lines, unknown fields, duplicate/limit-exceeded expand) |
| `4` | Security error (path traversal, symlink escape, secret file, or secret-like content; values never printed) |
| `5` | Budget exceeded |
| `6` | `pack-verify` found modified/untracked files outside `allowed_edit_files` |

## Local Development & Tests

```bash
npm test
```

See `plan.schema.json`, `PACK_TEMPLATE.md`, `examples/plan.example.json`, and `fixture/` for schema and sample inputs.

## Antigravity Plugin

The `plugin/` directory contains the **NanoVec Pack** Antigravity plugin (`rules/`, `skills/`, `agents/`, `mcp_config.json`, `plugin.json`). Copy `plugin/` as `nanovec-pack` to:

- Global: `~/.gemini/config/plugins/nanovec-pack` (Windows: `C:\Users\<username>\.gemini\config\plugins\nanovec-pack`)
- Project-only: `<project-root>/.agents/plugins/nanovec-pack`

Reload Antigravity and enable **NanoVec Pack** under **Customizations > Installed**. See [plugin/README.md](./plugin/README.md) for details.

## 日本語サマリー

- 強いモデルが NanoVec で対象を特定して書いた `plan.json` から、ローカル実ファイルの指定行をプログラムで正確に切り出し、`PACK.md` と `manifest.json` を生成するゼロ依存 CLI です。
- パス脱出・シンボリックリンク脱出・秘密ファイル（`.env`、鍵、認証情報）・秘密らしき本文・予算超過をエラーで安全に停止します。
- `pack-expand`（最大 2 回）で `NEED_CONTEXT` に対応し、`pack-verify` で編集が `allowed_edit_files` 内に収まっているかを判定します。
- 詳しい仕組みと導入手順は [Qiita の解説記事](https://qiita.com/NanoVec/items/1e538db737a849515c13) を参照してください。

## License

MIT ([LICENSE](./LICENSE))
