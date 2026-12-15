# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。
新しい依存は足さない。足す必要が出たら、名前を挙げてナンさんの承認をもらってから入れる。

## 0. 前提の確認

- [x] 0.1 `normalizeTagName` の変換 (NFKC → 書式の文字の除去 → 空白と `#` の除去 → 大文字と小文字 → NFKC) が、node (24) と headless の chromium で、試す入力 (大文字・全角・日本語・`İ`・`ẞ`・合成の文字) について同じ結果になることを確かめる (design の「ユーザーが判断する点」の 4)。
      確かめ: node と chromium の page.evaluate で同じ入力の結果を比べる (使い捨てのスクリプト。結果を tasks に書く)
      - 結果 (2026-12-15): node 24.18.0 と HeadlessChrome 141 で、` #ToDo `・`ｔｏｄｏ`・`仕事`・`İstanbul`・`ẞtraße`・`ＡＢＣ①`・`ﾃﾞｰﾀ`・`e`+結合アキュート・`Ǆ`・`ﬃ`・`ΣΑΣ`・`㍿`・`Ⅻ`・`K`+ケルビン記号 の 14 件の結果が同じで、どれも 2 回目の変換で変わらなかった
        (`İstanbul` は `i̇stanbul` (i と結合の点) になる)
      - 追記 (2026-12-15、review 2 回目の後): 変換の順を直した。node 24.18.0 で、割り当て済みのすべてのコードポイントの前後に文字を足した 702 万件で冪等を確かめた。
        chromium での網羅は 3.1 の browser-check で、`tag-name.spec.ts` と同じ網羅をページの中で実行して node の結果と比べる
- [ ] 0.2 1 回の operator で `saveTag` と `attach` を並べたとき、`attach` の consume が `saveTag` の結果を読めることを確かめる (Decision 3 の前提)。
      確かめ: 1.2 のテスト「手元に無いタグを付けた投稿」が通ること
- [ ] 0.3 `tags.name` の一意の制約でテーブル定義が変わったワークスペースを開くと、tag が作り直され、ランダムな ID の `saveTag` が ignored になることを確かめる (Decision 1 の前提)。
      確かめ: spec builtin-tag の「前の形のタグのあるワークスペースを開く」のテスト (ファイルの保存先の端末で、前の形の記録と operation を書いてから開く。`test/src/helper/db-format.ts` の記録を書き換える helper を使う)

## 1. core

- [ ] 1.1 `client-core/src/plugin/builtin/tag/name.ts` に `normalizeTagName`・`isWellFormedTagName`・`isValidTagName`・`tagIdOf` を置く。
      tag の `saveTag` の operation の関数が `tagIdOf` を通すようにし、`saveTag` の allow を足し、`tags.name` に一意の制約を足す (`UPDATE_FORMAT=1` で `format.json` の `tags` を書き換える)。
      `getTagByName` と `hasTag` は ID で引き、`fetchTagByName` を消す。core の `getTagsByRecordIds` を足す。`tag/attach-by-name.ts` に `attachTagByName` を置く (Decision 1〜4)。
      tag を汎用の見本に使うテストの入力を規則の形に直す (大文字の名前 → 小文字、ランダムな `tagId` で作った受信の `saveTag` → `tag:` + 名前):
      `operation-sync.spec.ts`・`workspace.spec.ts`・`plugin-runtime.spec.ts`・`helper/plugin.ts` の label・`browser-check.ts` ほか、`grep -rn "saveTag\|saveLabel\|tagId" test/src client-web/scripts` で出るもの。
      直すのは入力だけで、期待値は変えない (期待値を変えたくなったら止めて報告する)。
      確かめ: `test/src/client-core/plugin/builtin/tag.spec.ts` と新しい `tag-name.spec.ts` で spec builtin-tag の変えた・足したシナリオ。
      `saveTag` の consumer に、同じ名前で別の ID の行があれば throw する検査を足す (tsutil の upsert は一意の組の衝突で黙って行を置き換えるため)。
      `test/src/client-core/table-rebuild.spec.ts` の重なったタグの作成 (542 行付近。同じランダムな `tagId` で名前の違う 2 つの `saveTag` から「名前が前の方」を確かめる) は、
      新しい allow では成り立たないので、spec builtin-tag の変更後の「重なったタグの作成」(同じ名前で色の違う 2 つ、前の色が残る) に書き換える (期待値を変える唯一の例外。spec の変更に従う)。
      allow を外すと「ID と名前の合わない saveTag の受信」が落ち、consumer の検査を外すと「同じ名前で別の ID の行の保存」が落ち、一意の制約を外すと形式の固定と 0.3 のテストが落ちることを確かめて戻す
- [ ] 1.2 message の `operation.post(text, tagNames)` を `attachTagByName` を続ける形にする (Decision 3)。
      確かめ: `test/src/client-core/plugin/builtin/message.spec.ts` で spec builtin-message の「投稿の operation」のシナリオ。既存の `post(text, tagIds)` の呼び出し (test・scripts) を名前に直す
- [ ] 1.3 収束の fixture (`test/src/client-core/plugin/builtin/fixture/tag.ts`) を直す: 2 つの端末で同じ名前のタグを違う色で作る手順を足し、偽造は「ID と名前の合わない saveTag」(ignored になる) にする。
      message の fixture は、投稿でタグを作る手順を足す。`UPDATE_FORMAT=1 pnpm run test` で `convergence.json` を更新する。
      `convergence.spec.ts` の「tag の operation がすべて applied」の確かめは、偽造が ignored になるので、偽造を除いた operation について確かめる形に直す (fixture の仕組みの規則「allow を持つプラグインの fixture には ignored になる手順を入れる」に合わせる)
- [ ] 1.4 変異テスト: `node test/src/script/mutate.ts --since <着手したときのコミット>`。生き残りは spec のシナリオに当たればテストを足し、そうでなければ理由を書く

## 2. 画面

- [ ] 2.1 宣言 `client-web/src/ui/message/ui.ts` に `tag` を足し、`useTimeline` の読む関数で `getTagsByRecordIds` を呼んで `TimelinePage` に `tags` を持たせ、`TimelineItem.vue` で `#名前` を出す (Decision 4・5)。
      確かめ: `test/src/client-web/ui/message/use-timeline.spec.ts` に、別の端末の `attach` と `detach` で表示中の件のタグが変わるテストを足す。補完のテスト (`define-ui.completion.spec.ts`) の `usePlugins().value.` の候補に `tag` が出ること
- [ ] 2.2 `usePostForm` にタグの入力を足し、`PostForm.vue` に入力欄を足す (Decision 5)。
      確かめ: `use-post-form.spec.ts` で、区切り・`#` の除去・変換・重なり・規則に合わない語・送れた後に空になる・失敗で残る。
      `timeline.dom.spec.ts` で spec message-timeline の「タグを付けて投稿する」「規則に合わないタグ」「Enter だけでは送らない」(タグの欄)「タグの付け外しの反映」

## 3. ブラウザと仕上げ

- [ ] 3.1 `client-web/scripts/check-page/check-page.ts` の `saveTags` と、`browser-check.ts` の timeline の場面で、タグを付けて投稿し timeline に出ることを確かめる。1,000 件の読み直しの時間を測り直して記録する。
      chromium のページの中で `normalizeTagName` の網羅 (0.1) を実行し、node の結果と同じことを確かめる (結果を tasks に書く)。
      確かめ: `node client-web/scripts/browser-check.ts --only timeline` と全シナリオが通ること
- [ ] 3.2 `document/architecture.md` (タグの ID は名前・名前の規則・「チャンネルは query と投稿時のタグ」の状態・レコードの ID の生成の記述) と `document/backlog.md` ([3]-4-4 済み、名前の変更・色の変更・補完・タグで絞り込むことの行き先) を直す
- [ ] 3.3 `pnpm run check` と client-web の `build` を通し、archive して `openspec validate --all` を通す
