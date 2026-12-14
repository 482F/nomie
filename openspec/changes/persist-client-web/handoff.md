# 引き継ぎメモ (2026-12-14、Claude Duet から Claude Code へ)

この change (client-web の永続化。backlog の「次に作る順」の 1 の B) を、Claude Code で続けるためのメモ。
作業が終わって archive するときは、このファイルを消す (archive に残さない)。

## どこまで終わったか

- 前提の直し (済み・commit 済み)
  - tsutil `claude-duet/dev` の f1f62ea: `serializeTableDef` を、`init()` が実行する DDL と一致させた (change `serialization-matches-ddl`、archive 済み)。
    直列化は `{ types, sql }`、DDL は正規の形 (列は名前順、unique の組は整列、PK と同じ unique を拒む、名前はすべて引用、FK は列名順、STRICT)。
    `normalizeSqlText` と `findNonCanonicalTables` を export
  - nomie `claude-duet/dev` の a1b2cc7: 上に合わせ、ログの表の DDL を正規の形 (STRICT) にし、ビルトインの `format.json`・`convergence.json` を更新。
    テスト「DB の表は正規の形」(`findNonCanonicalTables`) を足した
  - nomie は `link:../../tsutil` で tsutil を使う。nomie の `claude-duet/dev` を動かすときは、tsutil も `claude-duet/dev` にする
  - 検査: tsutil `pnpm run check` (550 pass) と `check:all` (ブラウザ 356 pass)、nomie `pnpm run check` と `test:yield` (596/596)、ミューテーションは対象 0、pinipi は変更なし
- この change (設計は承認済み。コードは書いていない)
  - proposal.md・design.md・tasks.md・specs/ は書いた。`openspec validate persist-client-web --strict` と prettier は通る
  - design-critic を 4 回通した。review.md は 4 回目 (直したところだけを見た点検) の結果で、その 1 つの指摘 (「起動した」を `host.ts` の一番外のコードの最後の文で送る) は直してある。
    4 回目は範囲を絞ったので、実装の前に全体の点検をもう一度走らせてもよい
  - 「ユーザーが判断する点」はすべて決まった (2026-12-14)。design に「決定」と書いてある (下の「決まったこと」)
- tsutil の消す API の change (tasks の 2): `../tsutil/openspec/changes/delete-sqlite-wasm-opfs/` に下書きがある (tsutil `claude-duet/dev` に commit 済み。コードは書いていない)
  - design-critic を 1 回通し、結論は「直してから進める」(その review.md)。まだ直していない。主な指摘:
    接続を持つ Worker が失われた後の `close` は、ロックが手放されるのを待たずに成功するので、直後に消すと多くの場合 `SqliteWasmAlreadyOpenError` になる
    (素の API で、Worker の `terminate()` 直後の `ifAvailable` が 20 回中 19 回取れなかった)。tsutil の D2 の「待たない」と、nomie の Decision 2 の「待たない」を見直す必要がある
  - 勧める直しの案 (まだユーザーに聞いていない): 消す処理にも開く処理と同じ `ifOpen` (既定は `'fail'`) と `signal` を持たせ、nomie は `'wait'` で呼ぶ (nomie の Decision 1 で開く処理を待たせるのと同じ理由)。
    消せずに残ると、登録を外した後に DB がどこからも指されずに残るので、ユーザーに判断を求める
  - 同じ review の推測の指摘: 途中で止まった削除で「DB だけ残りジャーナルが消える」状態は、sahpool の中で DB のファイルを先に消せば防げる見込み (design の案 A〜C より小さい案)

## 次の一歩

1. tsutil の change `delete-sqlite-wasm-opfs` の review.md の指摘を直す (上の勧める直しの案をユーザーに確かめる)。nomie の Decision 2 も合わせて直す。
   design-critic を走らせ直し、tsutil の change をユーザーに確かめてから実装する (`check:all` まで)
2. nomie の tasks の 1 (確かめていない前提) をブラウザで確かめる。崩れたら止めて報告する
3. 残りの tasks を実装し、6 の仕上げ (check・test:yield・prettier・ブラウザでの確認・ミューテーション) の後に archive して、各リポジトリの `claude-duet/dev` に commit する

## 決まったこと (ユーザーが確かめた)

- 2026-12-14: B の範囲は勧める案のとおり (OPFS の保存先の口、tsutil の消す API、本体の Worker と 1 つのタブだけが使うことと引き継ぎ、`SessionEndedError` の写し)。
  入れ直す口・プラグインを足す口・端末 DB を失ったことの検出・起動時の broken の知らせ・保存の失敗の知らせは、画面と一緒に作る change に送る
- 2026-12-14: 起動時に `navigator.storage.persist()` を求める (結果は問わない。web 版は試用で、消されうることは受け入れる。Tauri 版はファイルに置く)
- 2026-12-14: 確かめるのは PC の Chromium だけ。Firefox・Safari は確かめない
- 2026-12-14: パスワードはこの change では平文で保存する。web 版の暗号化は別の PoC (ブランチ `claude-duet/poc-web-encryption`。この change には入れない)。
  PoC の結論は「web 版の暗号化は tsutil の sqlite-wasm の作り直しが要るので、当面は Tauri 版だけで暗号化する」。ユーザーは、Tauri で暗号化できれば web 版は必須でないと言った
- 2026-12-14: 常駐の端末は用意しない。同期は 2 台が同時に接続しているときだけ進めばよい (backlog の f7ccd70・978e165 に記録)
- 2026-12-14: tsutil の直し (上の f1f62ea) の各点 (直列化の形、正規の DDL と自動の整形、`setUniques` の拒否、SQLite を読む検査) は承認済み。
  ビルトインでないプラグインは `createTableDef` からしか表を作れず、生の SQL は読むだけなので、正規の形になる。手で書いた DDL はログの表だけで、nomie のテストが確かめる
- 2026-12-14: persist-client-web の「ユーザーが判断する点」:
  - OPFS の置き場所は `/nomie/terminal` と `/nomie/workspaces/<actorId>` (戻せない)
  - 端末 DB の形式が変わったら、原因を示して失敗する (自動で作り直さない)
  - 新しいタブは、前のタブが DB を手放すまで待つ
  - 本体の喪失の検出は、この change から外す (`SessionEndedError` の写しは残す)
  - dev サーバの番号は 35942 に固定し、使えなければ起動しない (5173 は vite の既定でほかのプロジェクトと重なるので不可。ユーザーの指示で乱数で選んだ)
  - テストと本番の SQLite の差は、この change では揃えない (ブラウザでの確認で並べた operator を通す)

## 未決の点

- tsutil の消す API が待つかどうか (上の「勧める直しの案」)
- design の「確かめていない前提に乗る判断」(ビルドした画面の入れ子の Worker、sqlite-wasm での形式の照合、本体の Worker の評価の途中の失敗が `error` になること)
- 確かめていない: `operationLog.close()` が reject しうるか、式の深さが sqlite-wasm の上限 1000 を超える文が無いか

## 注意点

- 試作 (本体の Worker・引き継ぎ・入れ子の Worker を確かめた) のコードは commit していない。確かめたことは design の「試作で確かめたこと」にある。tasks の 1.3 は試作を広げる前提なので、作り直す
- Claude Duet の作業場所 (共有フォルダ) では、`.svg` を書くと c2pa のメタデータが足される。nomie の `client-web/public/vite.svg` と `client-web/src/assets/vue.svg` の差分がそれだけなら commit しない
- backlog の f7ccd70・978e165 は、prettier を確かめて差分なし (2026-12-14)
- ブラウザでの確認と `check:all` は、Claude Duet の作業場所では playwright の headless shell (Chromium 141) で走らせた。手元ではふつうの Chromium で走らせる。
  CDP の `Page.setWebLifecycleState` による凍結は headless では効かなかった
