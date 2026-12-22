# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。
新しい依存は足さない。足す必要が出たら、名前を挙げてナンさんの承認をもらってから入れる。
部品は vueutil の部品を使い、素の `button`・`input`・`textarea` を書かない。vueutil に部品を足す必要が出たら、止めて報告する (vueutil の story・テスト・VRT が要る)。

## 0. 前提の確認

- [x] 0.1 1 つの端末で、同じ bases から message の `edit` を 2 回出すと heads が 2 つになり、`getMessage` の `conflicted` が真になることを確かめる (DOM のテストと browser-check で競合を作る手段)。
      確かめ: `test/src/client-core/plugin/builtin/message.spec.ts` の既存のテストか、試しのテスト (残すなら既存のファイルに足す)
      結果: use-note.spec.ts と note.dom.spec.ts の競合のテストで、同じ bases の 2 つの edit が競合になることを使っている

- [x] 0.2 node のテストで、端末に、元にした版 (v2) の届いていない edit (v3) だけを受信させる手段を確かめる (spec message-note の「途中の版が届いていない」。DOM のテストの Worker には受信させる operation を選ぶ口が無い)。
      候補は `test/src/helper/c2c.ts` の `joinProbe` で v3 の operation を送ること。
      確かめ: 試しのテストで、受信した端末の `getMessage` が競合 (heads 2 つ) になり、後から v2 を送ると heads が 1 つに戻ること - 結果で 4.1 のこのシナリオを node と DOM のどちらに置くかを決め、ここに書く
      結果: node に置いた。`joinProbe` から post (v1) と v3 だけを送ると競合と「届いていない版」になり、v2 を送ると消える (use-note.spec.ts。後から届く件もここで確かめる)

- [x] 0.3 (chromium が使えるようになってから) chromium (browser-check と同じ headless) で、件の要素を一覧の上端に置く位置合わせ (2026-12-22 に 3 分の 1 から改めた。design の Decision 5) と、置いた直後の scroll の知らせ (上端・下端の判定が誤って働かないこと) を、試しのページか今の timeline に `at` の最小の分岐を足して確かめる (design の「いちばん自信の無い点」)。
      確かめ: 試しで件が見える範囲にあり、scroll の知らせで形が変わらないこと - 思ったとおりでなければ止めて報告する

## 1. 外枠: 1 件へのリンクと行き先の口

- [x] 1.0 message の core の `getTimelineRange` に `side` (`'oldest'`・`'newest'`) を足す。
      確かめ: `test/src/client-core/plugin/builtin/message.spec.ts` に spec builtin-message の「新しい側の limit 件」、既存の範囲のテストに `side: 'oldest'` を足す。`node test/src/script/mutate.ts --since 5eb6aa9` の生き残りを報告に書く
- [x] 1.1 `client-web/src/shell/record-types.ts` に 1 件へのリンクにできる type の一覧を置く。`client-web/src/ui/define-ui.ts` の `target` が空文字列の引数を落とすようにし (Decision 4)、`useLink()` を足す (Decision 3)。`client-web/src/shell/url.ts` に `recordLocation` を足す。
      確かめ: `test/src/client-web/ui/define-ui.spec.ts` に spec ui-plugin の「行き先」(空の引数)、「1 件へのリンク」、`test/src/client-web/shell/url.spec.ts` に `recordLocation` の符号化の往復。
      `record(messagePluginDef, 'x')` と `record(messageVersions, 'x')` が型エラーになること (`@ts-expect-error`)
- [x] 1.2 `client-web/src/shell/ui-plugins.ts` に `registerRecordScreens`・`recordScreen` と表 `recordScreens` を置き、`router.ts` に `r/:type/:id` の route を足す (Decision 2)。
      確かめ: 表が一覧の type を欠くと型エラーになること (`@ts-expect-error`)、`test/src/client-web/shell/router.dom.spec.ts` に spec ui-shell の「message の 1 件」「表に無い type」
      結果: 関数は `findRecordScreen` (表 `recordScreens` から引く。`registerRecordScreens` は要らなかった)。route のテストは url.spec.ts (memory history) に置いた

## 2. chat: message の UI プラグインを移して改める

- [x] 2.1 `client-web/src/ui/message/` を `client-web/src/ui/chat/` に移し、宣言の名前を `chat`、画面 `timeline` の引数を `q`・`at` にする。message の一覧の q を宣言のファイルの定数にし (`messages.name` から作る)、timeline の判定と既定の画面がそれを使う。既定の画面・eslint の対象のパス・`test/src/client-web/ui/message/` (→ `chat/`)・browser-check の URL を合わせる (Decision 1)。
      確かめ: `pnpm run check` が通ること (既存の timeline のテストが新しい URL で通る)。spec ui-shell の「既定の画面に置き換える」
- [x] 2.2 timeline の各件の作成時刻を `useLink().record(messages, id)` の `RouterLink` にする。
      確かめ: `test/src/client-web/ui/chat/timeline.dom.spec.ts` に spec message-timeline の「1 件を開く」
- [x] 2.3 `client-web/src/ui/chat/anchor.ts` (`at` の値の解析と組み立て) と、`use-timeline.ts` の `around` の読む形・下端での読み足し (`loadNewer`)・上限で落とす側 (`grow`)・読んでいる位置を書く口 (`writeAnchor`)、
      `use-timeline-scroll.ts` の位置合わせ (`placeAnchor`)・埋まらないときの読み足し・止まってから書く時計を足す (Decision 5)。
      確かめ: `test/src/client-web/ui/chat/anchor.spec.ts`。`test/src/client-web/ui/chat/use-timeline.spec.ts` に、`at` の件と前後 25 件を読むこと・最初の結果の後に止めた形に移ること・削除済みとまだ届いていない件の位置で開くこと・位置が求められないときに追従の形になること・
      知らせと印が `at` が外から替わるまで残ること・自分で書いた `at` で開き直さないこと・`at` が外から替わると始め直すこと・下端で後の件が 50 件以上なら読み足して `to` が後ろへ広がり、50 件未満なら追従に戻ること・
      下端の読み足しで 500 件を超えると古い側が落ち、そのあと範囲の途中に件が届いても新しい側 (読んでいる端) が残ること・上端で読み足した後は今のとおり新しい側が落ちること。
      既存の spec message-timeline の「新着」の「離れていれば数える」(押さずに下端まで読み進める) を足す。
      `timeline.dom.spec.ts` に spec message-timeline の「件の少ないワークスペースの位置で開く」「読んでいる位置を URL に書く」(時計は偽の時計で進める。要素の寸法を差し替える)、`at` の件に `data-highlighted` が付くこと (位置は 5.1 の browser-check で確かめる)
      結果: 読んでいる位置の DOM のテストは偽の時計でなく実際の 300 ms を待つ (waitUntil が実際の時計で待つため)

## 3. マージの関数

- [x] 3.1 `client-web/src/ui/note/merge.ts` に、行の差分・`mergeLines`・`findMergeBase`・`hasMissingBases`・`hasConflictMarkers`・`proposeMerge` を置く (Decision 7)。
      確かめ: `test/src/client-web/ui/note/merge.spec.ts` に、spec message-note の「別の行の編集は両方を採る」「印の形」と、
      同じ変更を両方がしたとき 1 つになること、片方だけの変更、行の追加と削除、空の祖先、末尾の改行の有無を保つこと、
      共通の祖先が複数のとき (lamport, id) が最も後のもの、届いていない版でたどりが止まること、bases が循環した版でも止まること、`hasMissingBases`、3 つの heads を畳むこと、
      `hasConflictMarkers` が 3 種類の印の行のどれでも真で、`=======` だけの行では偽であること。
      差分の結果を祖先に当てると相手の本文に戻ること (いくつかの seed の乱数の本文で)
      結果: 隣り合う行の直しは 1 つの所として印で囲む (git と同じ)。spec の「3 つの heads」は隣り合わない行にした

## 4. note の画面

- [x] 4.1 `client-web/src/ui/note/` に宣言 (`ui.ts`)・`use-note.ts`・部品 (`NoteScreen.vue` が `id` を key に `NoteView.vue` を描く)・`index.ts` を置き、登録と 1 件の表に足す (Decision 6・8)。削除の確かめは画面の中に出す。まとめている間は heads と祖先の本文を横に出す。
      確かめ: `test/src/client-web/ui/note/use-note.spec.ts` (node) に、編集の bases と保存・変わっていなければ保存できない・編集中に heads が変わったら知らせて本文を書き換えない・自分の保存の間は知らせない・保存の失敗で編集欄を残す・
      編集中に削除されたら保存できない・編集中にログインし直して `can.edit` が偽になったら保存できない・まとめの bases がすべての heads であること・印が残っている間は保存できないこと・届いていない版の知らせ・削除の確かめでやめれば何も出さないこと・`can` の出し分けがログインし直しで変わること
- [x] 4.2 DOM のテスト `test/src/client-web/ui/note/note.dom.spec.ts` に、spec message-note の「後から届く」「他の端末の編集を反映する」「削除済み」「他のユーザの message」「保存する」「編集中に他の端末の edit が届く」「編集中に削除される」「削除する」「同じ行の編集は印で残す」「3 つの heads」「途中の版が届いていない」(0.2 の結果で node に置くならそちら)「別の画面に移る」「会話の中で見るに移る」「変えたまま別の件に移る」(DOM のテストでは `router.push` で移る。URL を直す経路は 5.1)「別の件に移る」と、まとめている間に heads と祖先の本文が出ること。
      2.2 の「1 件を開く」で note の画面が描かれることも足す。
      確かめ: 上のテストが通ること。leave と update のガードの確かめを 1 つずつ外すと、それぞれ「別の画面に移る」と「会話の中で見るに移る」「変えたまま別の件に移る」が落ちることを確かめて戻す
      結果: 「自分の保存の間は知らせない」は計算の条件 (保存中は偽) で持ち、テストでは保存の後に知らせが消えることだけを確かめた。保存の失敗は、ユーザを替えて出し分けを求め直す前に保存させて作る
      結果: 他の端末の編集・編集中の edit と削除・3 つの heads・途中の版は node のテスト (use-note.spec.ts) に置き、DOM は描画と確かめのダイアログに絞った。ガードを 1 つずつ外すと落ちることを確かめた (update を外すと 2 つ、leave を外すと 1 つ)

## 5. 確かめと記録

- [x] 5.1 `client-web/scripts/browser-check.ts` に note の場面 (上へスクロールして止めた timeline の件から開き、戻ると移る前の位置で開くこと・編集して保存・同じ bases の 2 つの edit で作った競合をまとめる・未保存で一覧に移ろうとして dialog でやめる・入力してから `page.close({ runBeforeUnload: true })` で beforeunload の dialog が出ること・本文を変えたままアドレス欄で件 B の URL に直し、dialog でやめると URL が件 A に戻ること (happy-dom の hash の書き換えは popstate を出さないので、DOM のテストでは `router.push` の取りやめを確かめ、URL を直す経路はここで確かめる)) と、chat の `at` の場面 (200 件の 100 件目を `at` にして開き、その件が一覧の見える範囲にあること) を足す。
      確かめ: `PLAYWRIGHT_BROWSERS_PATH=... node client-web/scripts/browser-check.ts` がすべて通ること
- [x] 5.2 `pnpm run check` を通し、`node test/src/script/mutate.ts client-web/src/ui/note/merge.ts client-web/src/ui/note/use-note.ts` を走らせて、生き残りにテストを足すか理由を書く (client-web のファイルで動かなければ報告する)。`pnpm exec prettier --check` で変えたファイルを確かめる。
      確かめ: どちらも通ること
- [x] 5.3 `document/architecture.md` (「1 件の開き方 (view) と thumbnail」「note の版」「ルーティングと URL」「UI 側のプラグインと描画用プラグイン」の状態と判断) と、
      `document/backlog.md` ([3] の 5 を済みにし、投稿の後のタグの付け外し・下書き・Markdown とリンク・複数の見せ方の表・`at` の URL を追従に戻ったら消すか・途中の版が届いていないときの見かけの競合・語の単位のマージを残す) を更新し、CLAUDE.md の構成 (`src/ui/chat`・`src/ui/note`) を直す。
      確かめ: `git diff` で、architecture.md の足した判断に前提・考え直す条件・守る仕組みがあること。「ルーティングと URL」の `?as=note` の例を `r/<type>/<id>` と外枠の表に直すこと
      結果: dialog の知らせは click の後に届くことがあるので数を待つ。beforeunload でやめたページをもう一度 close すると playwright が返らないので、コンテキストを閉じるときに閉じる
      結果: mutate.ts の複製に vueutil の symlink が無く client-web のテストが解けなかったので足した。
      `--since 5eb6aa9` (client-core) は 5 件のうち生き残り 1 件 (`fetchTimelineRange` の `return await` の await。async 関数の return なので結果が同じ)。
      use-note.ts は 99 件のうち生き残り 9 件。8 件に守りの条件のテストを足し (保存と削除の失敗・変えていない本文・始め直した編集・編集の間の削除・競合していない件のまとめ)、手で入れ直して落ちることを確かめた。
      残る 1 件 (`startMerge` の競合の条件) は、競合していなければ版を読まない (`versions` が null) ので同じ結果。
      merge.ts は 110 件のうち、58 分の上限で `findMergeBase` の途中 (216 行目) まで進んで生き残りなし。残り (`findMergeBase` の後半・`hasMissingBases`・`proposeMerge`) は走らせていない
      (無限ループになる変異が 60 秒ずつかかる)

## Workflow follow-up

- archive (`openspec-archive-change`) して specs に反映し、コミットする
