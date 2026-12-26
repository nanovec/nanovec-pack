# NanoVec Pack Plugin

Antigravity 用の NanoVec Pack プラグインです。計画役・実行役・検証役の 3 役割と `nanovec-pack` CLI、および `PreToolUse` 編集ガードを連携させます。

中身:

- `.antigravity-plugin/plugin.json` — Antigravity 用プラグインマニフェスト（表示名 `NanoVec Pack`、version `0.4.11`、Pack モード入口を含む `suggestedPrompts`）
- `mcp_config.json` — `npx -y nanovec-mcp@stable`（auto-root モード、サーバー名 `nanovec-code`、Rattle `.rt` を含む 14 言語対応）
- `hooks.json` / `scripts/pack-guard-hook.mjs` — `edit_file` / `write_file` 実行前の `PreToolUse` ガードフック（`.nanovec/active-pack.json` が存在するときのみ、許可外ファイルおよび `.nanovec/` 配下の編集系ツール呼び出しを拒否。なお、シェル実行（`run_command` 等）経由のファイル変更は事前ガードフックの対象外のため、`pack-verify` による事後検証で検知します）
- `rules/AGENTS.md` — 非対称ルール（旗艦モデル：センサー契約 `local_blind_spots` / `indexed_files_in_scope` ＋ 死角連動 `direct` ルーティング ／ 軽量モデル：物理・手順ガード厳格維持）
- `skills/nanovec-plan/SKILL.md` — `/nanovec-plan` 計画役スキル
- `skills/nanovec-edit/SKILL.md` — `/nanovec-edit` 実行役スキル（厳格スコープ維持）
- `skills/nanovec/SKILL.md` — `/nanovec` 自動モードスキル（Lean 1-Hop：親がセンサー契約で探索＋死角・高リスクを `direct` 分離、通常 3〜6 ファイルは単一 `PACK.md` で `nanovec-executor` へ 1 ホップ委譲 → `pack-verify` で完結）
- `agents/nanovec-planner.md` — 任意オプション：7 ファイル超の大規模タスク向け計画役サブエージェント（`model: pro`、既定フローでは未使用）
- `agents/nanovec-executor.md` — 実行役サブエージェント（`model: flash`、`read_file`/`edit_file`/`write_file`/`run_command`/`manage_task` 有効、`inheritMcp: false` かつ `inheritCustomizations: false` で MCP・サブエージェント起動を物理遮断、`../skills/nanovec-edit` と `../hooks.json` のみ明示適用）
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

## マルチクライアント構成と拡張ポイント

`plugin/` は共通コア資産（`rules/AGENTS.md`・`skills/`）とクライアント固有マニフェストを分離したレイアウトを採用しています。

```text
plugin/
├── .antigravity-plugin/plugin.json  # Antigravity 用マニフェスト
├── rules/AGENTS.md                  # 共通ルール（単一ソース）
├── skills/                          # 共通スキル（nanovec / nanovec-plan / nanovec-edit）
├── agents/                          # サブエージェント定義
├── hooks.json / scripts/            # PreToolUse ガード
└── mcp_config.json                  # 同梱 nanovec-code MCP 設定
```

- **共通コアの再利用**: `rules/AGENTS.md` と `skills/` に非対称コントラクトと手順ガードを集約しています。
- **将来のクライアント拡張**: Claude Code（`.claude-plugin/`）、Cursor（`.cursor-plugin/`）、Codex、Gemini CLI などの対応を追加する際は、既存の `.antigravity-plugin/plugin.json` や `rules/AGENTS.md` / `skills/` を壊さずにクライアント固有のマニフェストやルール定義を追加できます。
- **インストーラ互換**: `npx -y nanovec-pack@latest install`（および `--workspace`）は `plugin/` 一式をそのまま配置するため、将来のクライアント追加後も Antigravity 向けの導入コマンドはそのまま動作します。

## 検証

```bash
agy plugin validate --strict plugin
```

## 使い方

1. `/nanovec`（自動モード）または `/nanovec-plan`（計画のみ）からタスクを投げます。
2. 親（Neon / Carbon）が NanoVec で対象を特定（目安 5〜6 コール、`local_blind_spots.secret_filtered` や高リスク境界ファイルは即 `direct` 分離）し、残りの通常 3〜6 ファイルは原則 1 バッチ（7 ファイル以上または 8,000 トークン超の大規模変更は、Executor のトークン消費スパイクを抑えるため 1 バッチ 3〜5 ファイルの中小バッチ×2〜4 回に分割）で `.nanovec/packs/<task_id>/plan.json` を書き、`npx -y nanovec-pack@0.4.11 pack .nanovec/packs/<task_id>/plan.json` で `PACK.md`・`baseline.json`・`.nanovec/active-pack.json` を生成します。
3. `nanovec-executor`（Helium / Flash）が `PACK.md` と許可ファイルのみを扱って編集・テスト実行までを 1 パスで完走します（MCP 探索とサブエージェント起動は無効化、許可外ファイルや `.nanovec/` に対する編集系ツール呼び出しは `PreToolUse` ガードフックで拒否し、シェル実行等の監視対象外ツールによる変更は `pack-verify` で事後検証します）。不足があれば `NEED_CONTEXT` で最大 2 回まで `pack-expand` を要求します。
4. 編集後に `npx -y nanovec-pack@0.4.11 pack-verify <task_id>` で `baseline.json` 時点から新たに変化したファイルのみが許可ファイル内か確認します（通過すると `.nanovec/active-pack.json` を自動解除）。`ok: true` かつテスト全合格なら追加の `nanovec-verifier` を起動せず完了報告します。途中終了した場合は `npx -y nanovec-pack@0.4.11 pack-close` でガードを解除できます。

- **モデル切替時のキャッシュミス対策**: 長い会話の途中でモデルを切り替える場合は、フェーズ境界で `/compact` を実行することを推奨します。
