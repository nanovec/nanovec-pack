# NanoVec Pack Plugin

Antigravity 用の NanoVec Pack プラグインです。既存の NanoVec プラグインとは別名（`nanovec-pack`）で動作し、計画役・実行役・検証役の 3 役割と `nanovec-pack` CLI を連携させます。

中身:

- `plugin.json` — 表示名 `NanoVec Pack`、version `0.1.0`、Pack モード入口を含む `suggestedPrompts`
- `mcp_config.json` — `npx -y nanovec-mcp@0.9.25 --root .`（サーバー名 `nanovec`）
- `rules/AGENTS.md` — Pack モード対応ルール（計画／実行／検証、`nanovec-pack` CLI 呼び出し、セッション分離、`NEED_CONTEXT` 申告）
- `skills/nanovec-plan/SKILL.md` — `/nanovec-plan` 計画役スキル
- `skills/nanovec-edit/SKILL.md` — `/nanovec-edit` 実行役スキル
- `skills/nanovec/SKILL.md` — `/nanovec` 自動モードスキル（計画 → `pack` → 編集 → `pack-expand` → `pack-verify` → 検証）
- `agents/nanovec-planner.md` — 計画役サブエージェント（`model: pro`）
- `agents/nanovec-executor.md` — 実行役サブエージェント（`model: flash`、MCP 継承なし）
- `agents/nanovec-verifier.md` — 検証役サブエージェント（`model: pro`）
- `assets/logo.png` — プラグインロゴ

## Antigravity への導入

この `plugin/` フォルダを `nanovec-pack` という名前で次のどちらかへコピーします。

- 全ワークスペースで使う: `~/.gemini/config/plugins/nanovec-pack`（Windows: `C:\Users\<ユーザー名>\.gemini\config\plugins\nanovec-pack`）
- 特定プロジェクトだけで使う: `<プロジェクトルート>/.agents/plugins/nanovec-pack`

Antigravity を再起動し、左サイドバーの **Customizations > Installed** に **NanoVec Pack** が表示されていることを確認して有効化してください。

## 検証

```bash
agy plugin validate --strict plugin
```

## 使い方

1. `/nanovec`（自動モード）または `/nanovec-plan`（計画のみ）からタスクを投げます。
2. 計画役が NanoVec で対象を特定して `.nanovec/packs/<task_id>/plan.json` を書き、`npx -y nanovec-pack@0.1.0 pack .nanovec/packs/<task_id>/plan.json` で `PACK.md` を生成します。
3. 実行役は生成された `PACK.md` のみを読んで編集し、不足があれば `NEED_CONTEXT` で最大 2 回まで `pack-expand` を要求します。
4. 編集後に `npx -y nanovec-pack@0.1.0 pack-verify <task_id>` で変更が許可ファイル内か確認し、検証役が最終判定を行います。
