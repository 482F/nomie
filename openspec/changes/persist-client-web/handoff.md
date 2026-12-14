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
- この change (書きかけ。コードは書いていない)
  - proposal.md・design.md・tasks.md・specs/ は書いた。`openspec validate persist-client-web --strict` と prettier は通る
  - review.md は、1 回目の design-critic の結果 (結論「直してから進める」)。指摘 1〜8 と「ユーザーが判断すべき点」は、design に反映した
    (用意の失敗の知らせ、初めての起動の競合、引き継がれた本体の中止と Worker の終了、Worker の側の型と lint、origin の固定、本体の喪失の検出を外す案など)
  - 直した後の design に、2 回目の design-critic はまだ走らせていない
  - design の「ユーザーが判断する点」の 5 つの判断 (端末 DB の形式の変化の扱い、前のタブを待つか、本体の喪失の検出を外すか、dev サーバの番号、テストと本番の SQLite の差) は、まだユーザーに聞いていない。
    design・specs・tasks は、どれも勧める案の前提で書いてある

## 次の一歩

1. 直した design に design-critic を走らせ、指摘を直す (review.md を上書きしてよい)
2. 「ユーザーが判断する点」の 5 つの判断と、戻せない判断 (OPFS の置き場所の名前) をユーザーに確かめる。勧める案と違う案を選んだら、各項の「変わるところ」を直す
3. tasks の 1 (確かめていない前提) をブラウザで確かめる。崩れたら止めて報告する
4. tasks の 2 (tsutil の消す API) は tsutil の別の change として起票し、ユーザーの確認を経てから実装する
5. 残りの tasks を実装し、6 の仕上げ (check・test:yield・prettier・ブラウザでの確認・ミューテーション) の後に archive して、各リポジトリの `claude-duet/dev` に commit する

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

## 未決の点

- 上の 5 つの判断と、OPFS の置き場所の名前 (design の「ユーザーが判断する点」)
- design の「確かめていない前提に乗る判断」(ビルドした画面の入れ子の Worker、sqlite-wasm での形式の照合、Worker の `error` と `self.close()` の直前の知らせ)
- 確かめていない: `operationLog.close()` が reject しうるか、式の深さが sqlite-wasm の上限 1000 を超える文が無いか

## 注意点

- 試作 (本体の Worker・引き継ぎ・入れ子の Worker を確かめた) のコードは commit していない。確かめたことは design の「試作で確かめたこと」と review.md にある。tasks の 1.3 は試作を広げる前提なので、作り直す
- Claude Duet の作業場所 (共有フォルダ) では、`.svg` を書くと c2pa のメタデータが足される。nomie の `client-web/public/vite.svg` と `client-web/src/assets/vue.svg` の差分がそれだけなら commit しない
- backlog の f7ccd70・978e165 は、prettier を確かめて差分なし (2026-12-14)
- ブラウザでの確認と `check:all` は、Claude Duet の作業場所では playwright の headless shell (Chromium 141) で走らせた。手元ではふつうの Chromium で走らせる。
  CDP の `Page.setWebLifecycleState` による凍結は headless では効かなかった (review.md)
