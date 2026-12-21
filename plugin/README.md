# NanoVec Pack Plugin

Antigravity 用の NanoVec Pack プラグインです。計画役・実行役・検証役の 3 役割と `nanovec-pack` CLI、および `PreToolUse` 編集ガードを連携させます。

中身:

- `plugin.json` — 表示名 `NanoVec Pack`、version `0.4.0`、Pack モード入口を含む `suggestedPrompts`
- `mcp_config.json` — `npx -y nanovec-mcp@0.9.30`（auto-root モード、サーバー名 `nanovec-code`、Rattle `.rt` を含む 14 言語対応）
- `hooks.json` / `scripts/pack-guard-hook.mjs` — `edit_file` / `write_file` 実行前の `PreToolUse` ガード（`.nanovec/active-pack.json` が存在するときのみ許可外ファイルの編集をブロック）
- `rules/AGENTS.md` — Pack モード対応ルール（計画／実行／検証、`nanovec-pack` CLI 呼び出し、セッション分離、`NEED_CONTEXT` 申告）
- `skills/nanovec-plan/SKILL.md` — `/nanovec-plan` 計画役スキル
- `skills/nanovec-edit/SKILL.md` — `/nanovec-edit` 実行役スキル
- `skills/nanovec/SKILL.md` — `/nanovec` 自動モードスキル（v0.4.0 Lean 1-Hop：親 Pro が直接最小限探索＋`pack` 実行 → `nanovec-executor` Flash が 1 パスで編集・テスト → 決定論的 `pack-verify` で完結）
- `agents/nanovec-planner.md` — 任意オプション：7 ファイル超の大規模タスク向け計画役サブエージェント（`model: pro`、既定フローでは未使用）
- `agents/nanovec-executor.md` — 実行役サブエージェント（`model: flash`、`read_file`/`edit_file`/`write_file`/`run_command` sandbox 有効、MCP 継承なし）
- `agents/nanovec-verifier.md` — 任意オプション：失敗診断・大規模タスク向け検証役サブエージェント（`model: pro`、既定フローでは未使用）
- `assets/logo.png` — プラグインロゴ

## Antigravity への導入（1 コマンド）

```bash
# 全ワークスペースで使う（~/.gemini/config/plugins/nanovec-pack）
npx -y nanovec-pack@latest install

# 特定プロジェクトだけで使う（<プロジェクトルート>/.agents/plugins/nanovec-pack）
npx -y nanovec-pack@latest install --workspace
```

Antigravity を再起動し、左サイドバーの **Customizations > Installed** に **NanoVec Pack** が表示されていることを確認して有効化してください。

- **Windows 補足**: PowerShell の実行ポリシー等で `npx` が止まる場合は、コマンドプロンプト（`cmd`）または Git Bash で実行してください。
- **既存 `nanovec` プラグイン／`nanovec-mcp` との併用（二重登録の回避）**: 本プラグインには `nanovec-code` MCP（auto-root モード）が同梱されています。Antigravity ではプラグインごとに別 MCP として登録されるため、単体の `nanovec` プラグインや手動の `.mcp.json` に `nanovec-code` を入れている場合は、単体 `nanovec` プラグイン側を OFF にするか定義を 1 つに統一してください。

## 検証

```bash
agy plugin validate --strict plugin
```

## 使い方

1. `/nanovec`（自動モード）または `/nanovec-plan`（計画のみ）からタスクを投げます。
2. 親（Pro）が NanoVec で対象を特定（目安 5〜6 コール）し、3〜6 ファイルは原則 1 バッチ（7 ファイル以上のみ 2〜4 バッチ）で `.nanovec/packs/<task_id>/plan.json` を書き、`npx -y nanovec-pack@0.4.0 pack .nanovec/packs/<task_id>/plan.json` で `PACK.md`・`baseline.json`・`.nanovec/active-pack.json` を生成します。
3. `nanovec-executor`（Flash）が `PACK.md` と許可ファイルのみを扱って編集・テスト実行までを 1 パスで完走します（許可外ファイルへの書き込みは `PreToolUse` フックで物理ブロック）。不足があれば `NEED_CONTEXT` で最大 2 回まで `pack-expand` を要求します。
4. 編集後に `npx -y nanovec-pack@0.4.0 pack-verify <task_id>` で `baseline.json` 時点から新たに変化したファイルのみが許可ファイル内か確認します（通過すると `.nanovec/active-pack.json` を自動解除）。`ok: true` かつテスト全合格なら追加の `nanovec-verifier` を起動せず完了報告します。途中終了した場合は `npx -y nanovec-pack@0.4.0 pack-close` でガードを解除できます。
