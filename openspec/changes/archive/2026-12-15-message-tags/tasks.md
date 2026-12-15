# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。
新しい依存は足さない。足す必要が出たら、名前を挙げてナンさんの承認をもらってから入れる。

## 0. 前提の確認

- [x] 0.1 `normalizeTagName` の変換 (NFKC → 書式の文字の除去 → 空白と制御文字 → 先頭の空白と `#` の除去 → 空白をまとめる → 大文字と小文字 → NFKC) が、node (24) と headless の chromium で、試す入力 (大文字・全角・日本語・`İ`・`ẞ`・合成の文字) について同じ結果になることを確かめる (design の「ユーザーが判断する点」の 4)。
      確かめ: node と chromium の page.evaluate で同じ入力の結果を比べる (使い捨てのスクリプト。結果を tasks に書く) - 結果 (2026-12-15): node 24.18.0 と HeadlessChrome 141 で、`#ToDo`・`ｔｏｄｏ`・`仕事`・`İstanbul`・`ẞtraße`・`ＡＢＣ①`・`ﾃﾞｰﾀ`・`e`+結合アキュート・`Ǆ`・`ﬃ`・`ΣΑΣ`・`㍿`・`Ⅻ`・`K`+ケルビン記号 の 14 件の結果が同じで、どれも 2 回目の変換で変わらなかった
      (`İstanbul` は `i̇stanbul` (i と結合の点) になる) - 追記 (2026-12-15、review 2 回目の後): 変換の順を直した。node 24.18.0 で、割り当て済みのすべてのコードポイントの前後に文字を足した 702 万件で冪等を確かめた。
      chromium での網羅は 3.1 の browser-check で、`tag-name.spec.ts` と同じ網羅をページの中で実行して node の結果と比べる - 追記 (2026-12-15、ナンさんの答えと点検の 3 回目の後): 名前は制御文字も除き、空白を `-` にする形にした (ナンさんの答えで `_` から `-` に変えた)。表示名の変換 (`normalizeTagDisplayName`) も足した。
      node で 2,457 万件の入力について、どちらも冪等で結果がどれも空か規則に合うことを確かめた
- [x] 0.2 1 回の operator で `saveTag`・`initDisplayName`・`attach` を並べたとき、`initDisplayName` と `attach` の consume が `saveTag` の結果を読めることを確かめる (Decision 3 の前提)。
      確かめ: 1.2 のテスト「手元に無いタグを付けた投稿」が通ること - 結果: message.spec.ts の「手元に無いタグを付けた post は、タグを作り、最初の表示名を付けて、message に付ける」が通った
- [x] 0.3 tag の形式 (type と `tags` の列) が変わったワークスペースを開くと、tag が作り直され、ランダムな ID の `saveTag` が ignored になることを確かめる (Decision 1 の前提)。
      確かめ: spec builtin-tag の「前の形のタグのあるワークスペースを開く」のテスト (ファイルの保存先の端末で、前の形の記録と operation を書いてから開く。`test/src/helper/db-format.ts` の記録を書き換える helper を使う) - 結果: table-rebuild.spec.ts の「前の形のタグ」で、tag の記録の bodies から表示名の type を除き、ランダムな ID の saveTag と attach をログと表に書いてから開くと、tag が作り直され、saveTag は ignored、attach は waiting、tags は空になった

## 1. core

- [x] 1.1 `client-core/src/plugin/builtin/tag/name.ts` に `normalizeTagName`・`isWellFormedTagName`・`isValidTagName`・`tagIdOf` と、表示名の `normalizeTagDisplayName`・`isWellFormedTagDisplayName`・`isValidTagDisplayName` を置く。
      tag の `saveTag` の operation の関数が `tagIdOf` を通すようにし、`saveTag` の allow を足す。
      type `initDisplayName` (先勝ち) と `rename` (後勝ちで先勝ちの段に勝つ) の operation・allow・consumer (未着なら waiting) と、`tags` の表示名の 6 列を足し、`Tag` に `displayName` を足す (Decision 6)。`UPDATE_FORMAT=1` で `format.json` を書き換える。
      `getTagByName` と `hasTag` は規則の検査をせずに ID で引き、`fetchTagByName` を消す。core の `getTagsByRecordIds` を足す。`tag/attach-by-name.ts` に `attachTagByName` を置く (Decision 1〜4・6)。
      tag を汎用の見本に使うテストの入力を規則の形に直す (大文字の名前 → 小文字、ランダムな `tagId` で作った受信の `saveTag` → `tag:` + 名前):
      `operation-sync.spec.ts`・`workspace.spec.ts`・`plugin-runtime.spec.ts`・`helper/plugin.ts` の label・`browser-check.ts` ほか、`grep -rn "saveTag\|saveLabel\|tagId" test/src client-web/scripts` で出るもの。
      直すのは入力だけで、期待値は変えない (期待値を変えたくなったら止めて報告する)。
      確かめ: `test/src/client-core/plugin/builtin/tag.spec.ts` と新しい `tag-name.spec.ts` で spec builtin-tag の変えた・足したシナリオ (変換の冪等は網羅で。時間がかかりすぎるなら、網羅のテストは node の project だけで走らせる)。- 結果: 網羅 (約 2,400 万の入力、2 つで約 105 秒) は `TAG_NAME_EXHAUSTIVE=1` のときだけにし、ふだんは前後の文字を代表に絞った約 4 秒の版を走らせる。網羅を node で実行して通った (2026-12-15)
      `saveTag` の consumer に、同じ名前で別の ID の行があれば throw する検査を足す (tsutil の upsert は一意の組の衝突で黙って行を置き換えるため)。
      `test/src/client-core/table-rebuild.spec.ts` の重なったタグの作成 (542 行付近。同じランダムな `tagId` で名前の違う 2 つの `saveTag` から「名前が前の方」を確かめる) は、
      新しい allow では成り立たないので、spec builtin-tag の変更後の「重なったタグの作成」(同じ名前で色の違う 2 つ、前の色が残る) に書き換える (期待値を変える唯一の例外。spec の変更に従う)。
      allow を外すと「ID と名前の合わない saveTag の受信」が落ち、表示名の allow を外すと「規則に合わない表示名の受信」が落ち、consumer の検査を外すと「同じ名前で別の ID の行の保存」が落ち、`rename` が `initDisplayName` に勝つ判定を外すと「変えた表示名は後勝ちで、最初の表示名に勝つ」が落ちることを確かめて戻す
- [x] 1.2 message の `operation.post(text, tags)` を `attachTagByName` を続ける形にする (Decision 3)。
      確かめ: `test/src/client-core/plugin/builtin/message.spec.ts` で spec builtin-message の「投稿の operation」のシナリオ。既存の `post(text, tagIds)` の呼び出し (test・scripts) を `{ name, displayName }` に直す
- [x] 1.3 収束の fixture (`test/src/client-core/plugin/builtin/fixture/tag.ts`) を直す: 2 つの端末で同じ名前のタグを違う表示名と色で作る手順と、並行な `rename` を足し、偽造は「ID と名前の合わない saveTag」と「規則に合わない表示名の rename」(ignored になる) にする。
      message の fixture は、投稿でタグを作る手順を足す。`UPDATE_FORMAT=1 pnpm run test` で `convergence.json` を更新する。
      spec convergence-test の「許可されない operation の受信」の列挙に tag を足す (archive で反映)。
      `convergence.spec.ts` の「tag の operation がすべて applied」の確かめは、偽造が ignored になるので、偽造を除いた operation について確かめる形に直す (fixture の仕組みの規則「allow を持つプラグインの fixture には ignored になる手順を入れる」に合わせる)
- [x] 1.4 変異テスト: `node test/src/script/mutate.ts --since <着手したときのコミット>`。生き残りは spec のシナリオに当たればテストを足し、そうでなければ理由を書く
      結果: `--since 08d372d` で 110 件の変異のうち生き残りは 12 件 (2026-12-15)。
      (1) `attachTagByName` の名前の検査: `tagIdOf` も同じ検査をするので重複。呼び出しを消した。
      手元に大文字の名前のタグ (別の Unicode の版の端末が作りうる) があっても、規則に合わない名前は throw するテストを足した
      (2) `attachTagByName` の表示名の検査: 手元に同じ名前のタグがあると `initDisplayName` を出さないので、この検査だけが残る。同じテストで落ちることを確かめた
      (3)(4) `initDisplayName` と `rename` の operation の関数の表示名の検査: operator からは allow でも止まるので、operation の関数を直に呼ぶテストを足し、両方の変異で落ちることを確かめた
      (5) `fetchOtherTagByName` の `return await` → `return`: 結果の変わらない変異
      (6) `fetchTagsByRecordIds` の空の配列での早い return: 結果の変わらない変異 (空の `IN` でも 0 行が返る。文を 1 つ省くだけ)
      (7)〜(9) `saveTag`・`initDisplayName`・`rename` の consumer の `await repo.saveTag(...)` の await を外す: テストでは区別できない変異。store は受けた順に文を流すので後の読み出しは書き込みの後になる。
      await は書き込みの失敗を consume に伝えるのに要るので残す
      (10)(11) `initDisplayName` の `0 <=` と `rename` の `<= 0` の等号を外す: 結果の変わらない変異。等しいのは同じ operation をもう一度 consume したときだけで、同じ値で書き直すだけ
      (12) `db-format.ts:403`: この change では prettier が書式を直しただけの行 (中身は前と同じ)
      変異テストは client-core だけを見る。画面は 2.1・2.2 のテストと 3.1 のブラウザでの確認で確かめる

## 2. 画面

- [x] 2.1 宣言 `client-web/src/ui/message/ui.ts` に `tag` を足し、`useTimeline` の読む関数で `getTagsByRecordIds` を呼んで `TimelinePage` に `tags` を持たせ、`TimelineItem.vue` で `#表示名` を出す (Decision 4・5)。
      確かめ: `test/src/client-web/ui/message/use-timeline.spec.ts` に、別の端末の `attach`・`detach`・`rename` で表示中の件のタグが変わるテストを足す。補完のテスト (`define-ui.completion.spec.ts`) の `usePlugins().value.` の候補に `tag` が出ること
      結果: use-timeline.spec に別の端末の付け外しと表示名の変更のテストを足した。補完は `usePlugins().value.` に `tag`、`useWatch` の `p.tag.core.` に `getTagsByRecordIds` が出る (2026-12-15)
- [x] 2.2 `usePostForm` にタグの並び (`tags`)・入力 (`tagDraft`)・`commitTag`・`removeTag` を足し、`PostForm.vue` にタグの並び (× のボタン付き) と入力欄を足す (Decision 5)。
      確かめ: `use-post-form.spec.ts` で、確定・`#` の除去・変換・表示名を保つ・手元のタグの表示名で出す・重なり・空は足さない・外す・送るときに打ちかけを確定・送れた後に空になる・失敗で残る。
      `timeline.dom.spec.ts` で spec message-timeline の「タグを付けて投稿する」「手元にあるタグを確定する」「タグを外す」「空になるタグ」「Enter だけでは送らない」「変換中は送らない」(タグの欄の 229 を含む)「タグの付け外しの反映」「表示名の変更の反映」
      結果: use-post-form.spec 11 件と timeline.dom.spec 11 件が通った。全体 46 ファイル 800 件が通った (2026-12-15)

## 3. ブラウザと仕上げ

- [x] 3.1 `client-web/scripts/check-page/check-page.ts` の `saveTags` と、`browser-check.ts` の timeline の場面で、タグを付けて投稿し timeline に出ることを確かめる。1,000 件の読み直しの時間を測り直して記録する。
      chromium のページの中で `normalizeTagName` と `normalizeTagDisplayName` の網羅 (0.1) を実行し、node の結果と同じことを確かめる (結果を tasks に書く)。
      確かめ: `node client-web/scripts/browser-check.ts --only timeline` と全シナリオが通ること
      結果 (2026-12-15): `check-page.ts` の `saveTags` は名前の形のまま使える (`browser-check.ts` の大文字のタグの名前を `before-reload` などに直した)。
      timeline の場面に、タグの欄の Enter での確定 (`#Browser Tag` → 名前 `browser-tag`・表示名 `Browser Tag`)・変換中の Enter で確定しない・Ctrl+Enter で打ちかけのタグも付けて送る・件に名前の順で `#表示名` が出る、を足した。全シナリオが通った。
      1,000 件の読み直し (どの件にもタグ 2 つ、読んだ件のタグも 1 回の呼び出しで読む): 最新の 51 件 7〜11 ms、500 件の範囲 39〜41 ms (タグを読まない前は 4〜7 ms と 16〜19 ms)。
      変換の網羅: node 24.18.0 の正規表現は chromium (HeadlessChrome 141) より 5,185 個多くの文字を割り当て済みとみる (U+0897 など。Unicode の版の違い) ので、両方で割り当て済みの 287,346 個の前後に文字を足した 2,414 万件で比べ、
      `normalizeTagName` と `normalizeTagDisplayName` の結果の digest がどちらも同じで、どちらの環境でも冪等で結果は空か規則に合った。
      chromium だけにまだ無い文字を含む名前は、その端末では規則に合わないと判定されうる (allow は版によらない部分だけを見るので、受信は止まらない。backlog の Unicode の版の注意のとおり)
- [x] 3.2 `document/architecture.md` (タグの ID は名前・名前の規則・「チャンネルは query と投稿時のタグ」の状態・レコードの ID の生成の記述) と `document/backlog.md` ([3]-4-4 済み、表示名を変える画面・色の変更・補完・タグで絞り込むこと・表示名で引く口・allow だけを変えると端末の結果が分かれることの行き先) を直す。architecture.md に「allow を変えるときは版かテーブル定義も変えて作り直しを起こす (検出する仕組みは無い)」を書く
- [ ] 3.3 `pnpm run check` と client-web の `build` を通し、archive して `openspec validate --all` を通す
