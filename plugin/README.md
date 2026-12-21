# NanoVec Pack Plugin

Antigravity 用の NanoVec Pack プラグインです。計画役・実行役・検証役の 3 役割と `nanovec-pack` CLI、および `PreToolUse` 編集ガードを連携させます。

中身:

- `plugin.json` — 表示名 `NanoVec Pack`、version `0.3.2`、Pack モード入口を含む `suggestedPrompts`
- `mcp_config.json` — `npx -y nanovec-mcp@0.9.30`（auto-root モード、サーバー名 `nanovec-code`、Rattle `.rt` を含む 14 言語対応）
- `hooks.json` / `scripts/pack-guard-hook.mjs` — `edit_file` / `write_file` 実行前の `PreToolUse` ガード（`.nanovec/active-pack.json` が存在するときのみ許可外ファイルの編集をブロック）
- `rules/AGENTS.md` — Pack モード対応ルール（計画／実行／検証、`nanovec-pack` CLI 呼び出し、セッション分離、`NEED_CONTEXT` 申告）
- `skills/nanovec-plan/SKILL.md` — `/nanovec-plan` 計画役スキル
- `skills/nanovec-edit/SKILL.md` — `/nanovec-edit` 実行役スキル
- `skills/nanovec/SKILL.md` — `/nanovec` 自動ループモードスキル（大タスクを依存順サブタスクへ分解し、`pack`／`direct` を混在させて逐次ループ完走・JIT `plan.json` 生成・失敗時リトライ最大 1 回＋自動エスカレーション）
- `agents/nanovec-planner.md` — 計画役サブエージェント（`model: pro`）
- `agents/nanovec-executor.md` — 実行役サブエージェント（`model: flash`、MCP 継承なし）
- `agents/nanovec-verifier.md` — 検証役サブエージェント（`model: pro`、MCP 継承なし）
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
2. 計画役が NanoVec で対象を特定してサブタスク一覧を作成し、各 `pack` サブタスクの実行直前（Just-In-Time）に `.nanovec/packs/<task_id>/plan.json` を書き、`npx -y nanovec-pack@0.3.2 pack .nanovec/packs/<task_id>/plan.json` で `PACK.md`・`baseline.json`・`.nanovec/active-pack.json` を生成します。
3. 実行役は生成された `PACK.md` のみを読んで編集し、許可外ファイルへの書き込みは `PreToolUse` フックで物理ブロックされます。不足があれば `NEED_CONTEXT` で最大 2 回まで `pack-expand` を要求します。
4. 編集後に `npx -y nanovec-pack@0.3.2 pack-verify <task_id>` で `baseline.json` 時点から新たに変化したファイルのみが許可ファイル内か確認し（通過すると `.nanovec/active-pack.json` を自動解除）、前段サブタスクの未コミット変更を誤検知せずに連続ループを進めます。途中終了した場合は `npx -y nanovec-pack@0.3.2 pack-close` でガードを解除できます。
