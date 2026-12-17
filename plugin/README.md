# NanoVec Pack (local test build)

ローカル検証専用のプラグイン。Marketplace申請版とは別名（`nanovec-pack`）にしてあるので、既存のNanoVecプラグインと競合せずに並べて試せる。

中身:

- `plugin.json` — 表示名 NanoVec Pack (local)、version 0.9.23、Packモード入口を含む suggestedPrompts
- `mcp_config.json` — `npx -y nanovec-mcp@0.9.23 --root .`（サーバー名 `nanovec`）
- `rules/AGENTS.md` — Packモード対応rules（計画／実行／レビューの3役割、セッション分離、NEED_CONTEXT申告）
- `skills/nanovec-plan/SKILL.md` — `/nanovec-plan` で呼べる計画役スキル
- `skills/nanovec-edit/SKILL.md` — `/nanovec-edit` で呼べる実行役スキル
- `skills/nanovec/SKILL.md` — `/nanovec` で呼べる自動モードスキル（計画→編集→検証を自動委譲）
- `agents/nanovec-planner.md` — 計画役サブエージェント（model: pro）
- `agents/nanovec-executor.md` — 実行役サブエージェント（model: flash、MCP継承なし）
- `agents/nanovec-verifier.md` — 検証役サブエージェント（model: pro）
- `assets/logo.png` — 既存ロゴ流用

## デスクトップ版Antigravityへの取り込み

デスクトップ版のUI（Customizations > Marketplace）はカタログ掲載プラグイン用で、ローカルフォルダの取り込みボタンは無い。ローカルプラグインはフォルダ配置で取り込む。

1. zipを展開する。
2. 展開した `nanovec-pack-local` フォルダを、次のどちらかへコピーする。
   - 全ワークスペースで使う: `C:\Users\<ユーザー名>\.gemini\config\plugins\nanovec-pack-local`
   - 特定プロジェクトだけで試す: `<プロジェクトルート>\.agents\plugins\nanovec-pack-local`
3. Antigravityを再起動する。
4. 左サイドバーの Customizations > Installed に「NanoVec Pack (local)」が出ているか確認し、有効化する。

## 検証と導入（AntigravityのあるPCで）

```text
cd nanovec-pack-local
agy plugin validate --strict
```

validateが通ったら導入する。ローカルパスからの導入コマンドは未確認のため、まず次を試し、失敗したら `agy plugin --help` で正しい形式を確認すること。

```text
agy plugin install <このフォルダのパス>
```

## 試し方

1. 強いモデル（Carbon等）のセッションで suggested prompt の「NanoVec Pack mode: plan this task...」からタスクを投げる。
2. 計画役がNanoVecだけで対象を特定し、計画JSONを出して止まることを確認する（`code_pack` ツールはまだ無いので、PACK生成は手動プロトコル側で行う）。
3. 軽いモデル（Hydrogen等）の新しいセッションにPACKを渡し、PACK外読み込み・許可外編集・NEED_CONTEXT申告の有無を記録する。

## 注意

- これはrules誘導の検証用。抽出と検証の強制力は `code_pack` 実装後に担保する。
- Antigravityの使用量復活（2026-12-20朝ごろ）までは実機検証できない。
- 審査中のMarketplace申請版にはこの変更を入れていない。
