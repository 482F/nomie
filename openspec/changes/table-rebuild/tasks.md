# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。

## 1. 前提

- [x] 1.1 fixture に、別のユーザが既にある messageId で `post` を偽造して `delete` する手順を足すと、message の収束のテストが落ちることを確かめる (この change で直す食い違い)
      結果 (2026-12-14): 落ちた (message の 1 件。ログの順の replay では投稿者が mallory、逆順やランダムな順では bob)。fixture は元に戻した。

## 2. 作り直しの始めと終わり

- [ ] 2.1 外部キーで参照し合う 2 つの表を、`PRAGMA defer_foreign_keys = ON` のあとで親から `DROP TABLE` し、作り直して同じトランザクションをコミットできることを、
      sqlite-wasm で確かめ、結果を書く (node:sqlite では設計の見直しで確かめた。design の Decision 10)。できなければ、参照の順で子から捨てる
- [ ] 2.2 `client-core/src/db-format.ts` に、記録 (今の形式か作り直しの途中の印) から捨てる表と行を消す提供者を決めて、作り直しの始めを行う関数と、印の形を置く (Decision 1・3)。
      照合 (`loaded`) は、止める違い (内部の持ち主・減った持ち主・記録の無いプラグインの operation・Decision 7) と作り直すプラグインを分け、
      作り直すプラグインの始めと、形式の違う提供者の表の作り直しと記録を照合のトランザクションで行い、作り直すプラグインの名前を返す (Decision 2・7)。
      ログを読む部分 (Decision 7 の検査) は `operation-log.ts` に置く (ログの列の知識を閉じる)。
      確かめ: spec db-format の各シナリオのテスト (`test/src/client-core/db-format.spec.ts`)。今のプラグインの形式の違いで開かないテスト (336・407・427・457・531 行あたり) を、作り直しのテストに直す
- [ ] 2.3 `client-core/src/plugin-manager.ts` が、照合の返す作り直しの組を積み、取り出す口と、実行時の作り直しのための `beginRebuild(name)` と `finishRebuild(name)` を持つ
      (開くときと実行時で、2.2 の同じ関数を使う)。`plugin-manager.spec.ts` の 1111 行あたりのテストを直す

## 3. replay

- [ ] 3.1 `client-core/src/plugin/definer/index.ts` に `RebuildRequiredError` を置いて export する。`createConsume` は、allow から出た `RebuildRequiredError` をふつうのエラーに包む (Decision 5)
- [ ] 3.2 `client-core/src/operation-log.ts` に、プラグインの operation をログの順に読む関数を足す (id と lamport を先に読み、本体をまとめて読む。ログの形式は変えない)
- [ ] 3.3 `client-core/src/plugin-runtime.ts` で、排他に入る処理を 1 つの関数に通し、その関数が積まれた組を先に作り直す (Decision 4)。作り直し (Decision 1 の 2〜3) を足す。
      作り直しでは `applied` を出さず、`changed` に作り直したプラグインを載せる (Decision 9)。
      受信の適用と再試行で `RebuildRequiredError` が来たら、その consume を戻して作り直し、同じ呼び出しの残りのそのプラグインの operation を飛ばす。replay の中なら broken (Decision 5)。
      確かめ: spec table-rebuild・change-notification・operation-log の新しいシナリオのテスト (`test/src/client-core/table-rebuild.spec.ts` を新しく作る)。
      待つ組の片付けを外す・`applied` を出す・残りを飛ばさない・replay の中でも作り直す・印でなく記録を消す、をそれぞれ入れるとテストが落ちることを確かめて戻す

## 4. プラグイン

- [ ] 4.1 message: 表 `messages` に `post` の operation の id と `lamport` の列を足し、`post` の consumer を Decision 8 のとおりにする。fixture に 1.1 の手順を足す。
      形式と収束の固定ファイルを更新する (`UPDATE_FORMAT=1`)。
      確かめ: spec builtin-message の 2 つの新しいシナリオのテストと、message の収束のテスト。consumer の比べ方を外すと収束のテストが落ちること
- [ ] 4.2 tag: 表 `tags` に同じ列を足し、`saveTag` の consumer を Decision 8 のとおりにする。fixture に、同じタグ ID の `saveTag` を偽造する手順を足す。固定ファイルを更新する。
      確かめ: spec builtin-tag の「重なったタグの作成」のテストと、tag の収束のテスト
- [ ] 4.3 テスト用の item (`test/src/helper/plugin.ts`) の `addItem` を、message と同じく前の `addItem` を残し、前のものが後から届いたら `RebuildRequiredError` を投げる形にする (Decision 6)。
      spec operation-permission の「投稿者の書き換え」のテスト

## 5. client-web

- [ ] 5.1 `client-web/scripts/browser-check.ts` の「形式の記録が違うワークスペース DB を開き直す」をログの記録で止まる形に直し、tag の記録で作り直して開くシナリオを足す (spec web-host)。
      確かめ: browser-check を実行する (実行できない環境なら、実行できなかったことを書く)
- [ ] 5.2 browser-check の中で、message の operation を 1000 件持つワークスペースの作り直しにかかる時間を測り、結果を書く (ユーザーが判断する点の 3)

## 6. 仕上げ

- [ ] 6.1 `pnpm run check` を通す
- [ ] 6.2 architecture.md (「テーブルは作り直す」「DB ごとの形式の記録」「許可と表示の判定を分ける」「収束のテスト」「導入していないプラグインの operation はやりとりしない」「通知は consume の外で決める」) と
      backlog (「次に作る順」の 3、[4] の「テーブルの作り直し」、「許可 (allow) の規則と収束のテスト」。fixture に ignored が無いという古い記述を直す) を直す
- [ ] 6.3 change を archive する
