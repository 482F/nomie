# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。

## 1. 前提

- [ ] 1.1 fixture に、別のユーザが既にある messageId で `post` を偽造して `delete` する手順を足すと、message の収束のテストが落ちることを確かめる (この change で直す食い違い)
      結果 (2026-12-14): 落ちた (message の 1 件)。fixture は元に戻した。

## 2. 表の作り直し

- [ ] 2.1 外部キーで参照し合う 2 つの表を、`PRAGMA defer_foreign_keys = ON` のあとで親から `DROP TABLE` し、作り直して同じトランザクションをコミットできることを、node:sqlite と sqlite-wasm の両方で確かめ、結果を書く (design の Decision 10)。
      できなければ、参照の順で子から捨てる
- [ ] 2.2 `client-core/src/db-format.ts` の照合 (`loaded`) が、止める違い (内部の持ち主・減った持ち主・古い版か無い type の operation のあるプラグイン) と、作り直すプラグインを分け、
      作り直すプラグインの表の作り直し・提供者の行の削除・記録の削除と、形式の違う提供者の表の作り直しと記録を、照合のトランザクションで行い、作り直すプラグインの名前を返す (Decision 2・3・7)。
      ログを読む部分は `operation-log.ts` に置く (ログの列の知識を閉じる)。
      確かめ: spec db-format の各シナリオのテスト (`test/src/client-core/db-format.spec.ts`)。今のプラグインの形式の違いで開かないテスト (336・407・427・457・531 行あたり) を、作り直しのテストに直す
- [ ] 2.3 `client-core/src/plugin-manager.ts` が、照合の返す作り直しの組を積み、取り出す口を持つ。`plugin-manager.spec.ts` の 1111 行あたりのテストを直す

## 3. replay

- [ ] 3.1 `client-core/src/plugin/definer/index.ts` に `RebuildRequiredError` を置いて export する (Decision 5)
- [ ] 3.2 `client-core/src/operation-log.ts` に、プラグインの operation をログの順に読む関数を足す (id と lamport を先に読み、本体をまとめて読む。ログの形式は変えない)
- [ ] 3.3 `client-core/src/plugin-runtime.ts` に作り直し (Decision 1 の 2〜4) を足し、排他の中で行う処理の始めに待つ組を片付ける (Decision 4)。
      作り直しでは `applied` を出さず、`changed` に作り直したプラグインを載せる (Decision 9)。
      受信の適用と再試行で `RebuildRequiredError` が来たら、その consume を戻して作り直し、同じ呼び出しの残りのそのプラグインの operation を飛ばす。replay の中なら broken (Decision 5)。
      確かめ: spec table-rebuild の各シナリオのテスト (`test/src/client-core/table-rebuild.spec.ts` を新しく作る)。
      待つ組の片付けを外す・`applied` を出す・残りを飛ばさない・replay の中でも作り直す、をそれぞれ入れるとテストが落ちることを確かめて戻す

## 4. ビルトインのプラグイン

- [ ] 4.1 message: 表 `messages` に `post` の operation の id と `lamport` の列を足し、`post` の consumer を Decision 8 のとおりにする。fixture に 1.1 の手順を足す。
      形式と収束の固定ファイルを更新する (`UPDATE_FORMAT=1`)。
      確かめ: spec builtin-message の 2 つの新しいシナリオのテストと、message の収束のテスト。consumer の比べ方を外すと収束のテストが落ちること
- [ ] 4.2 tag: 表 `tags` に同じ列を足し、`saveTag` の consumer を Decision 8 のとおりにする。fixture に、同じタグ ID の `saveTag` を偽造する手順を足す。固定ファイルを更新する。
      確かめ: spec builtin-tag の「重なったタグの作成」のテストと、tag の収束のテスト
- [ ] 4.3 spec operation-permission の「投稿者の書き換え」のテスト

## 5. client-web

- [ ] 5.1 `client-web/scripts/browser-check.ts` の「形式の記録が違うワークスペース DB を開き直す」を、spec web-host の 2 つのシナリオ (ログの記録で止まる・tag の記録で作り直して開く) に分ける。
      確かめ: browser-check を実行する (実行できない環境なら、実行できなかったことを書く)

## 6. 仕上げ

- [ ] 6.1 `pnpm run check` を通す
- [ ] 6.2 architecture.md (「テーブルは作り直す」「DB ごとの形式の記録」「許可と表示の判定を分ける」「収束のテスト」) と backlog (「次に作る順」の 3、[4] の「テーブルの作り直し」、
      「許可 (allow) の規則と収束のテスト」。fixture に ignored が無いという古い記述を直す) を直す
- [ ] 6.3 change を archive する
