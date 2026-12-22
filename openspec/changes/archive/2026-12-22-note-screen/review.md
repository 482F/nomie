# Review

## 結論

直してから進める。「ユーザーが判断する点」の 6 は、spec のとおりに作ると、ふだんの chat の使い方 (少し上に戻ってから下端に戻る) でも追従に戻らなくなるのに、「見た目はほぼ変わらない」と書いてある。ユーザーはこの変化を知らずに承認しうる。加えて、いちばん自信の無い点を含む chromium でしか確かめられない前提が、確かめないまま tasks の最後に置かれている。

## 指摘

### 下端に戻っても追従に戻らなくなる。「見た目はほぼ変わらない」は誤り

- 根拠: change の `specs/message-timeline/spec.md` の「新着」は「下端を離れている間に下端まで読み進めたときは、表示中の最後の件より後の件があれば、その後の 50 件を読み足し、無ければ追従に戻る」としている。シナリオ「離れていれば数える」も「押さずに下端まで読み進めると、2 件が読み足され、もう一度下端に来ると追従に戻る」。
  今の `client-web/src/ui/message/use-timeline.ts` の `setFollowing(true)` は、下端に来たらすぐ `follow()` する。
  `use-timeline-scroll.ts` は、追従していない間の描き直しで見えていた最上の件を同じ位置に置く (`restoreAnchor`)。読み足した件は下に足されるので、読み足しの後は下端から外れ、もう一度下へスクロールしないと追従に戻らない。
  読み足しの後に新しい投稿が 1 件でも届いていれば、また読み足しになる。
- 確かさ: spec と今のコードの差は確かめた。使い心地への影響 (投稿が続く間は、スクロールでは追従に戻りにくい) は推測
- 放置した場合: `at` を使わない、ふだんの chat の画面で「少し上に戻ってから下端に戻る」たびに 2 回のスクロールが要り、投稿が続く間は「新着 N 件」を押すまで追従しない。design の「ユーザーが判断する点」の 6 はこれを「見た目はほぼ変わらない」と書いているので、ユーザーは変化を知らずに承認する。
  直すなら、新着の数が読み足しの 1 回分に収まる (間の件を飛ばさない) ときは今のとおり追従に戻す、などの条件を spec に足すか、変化をそのまま「判断する点」の 6 に書き直す

### chromium でしか確かめられない前提を、判断を求める前に確かめていない。確かめるタスクが最後にある

- 根拠: design の「いちばん自信の無い点」は `at` の位置合わせで、「browser-check (chromium) でしか確かめられない」と書く。ほかにも、`beforeunload` の dialog (Decision 8)、アドレス欄で URL を直したときのガードによる取りやめ (spec message-note「変えたまま別の件に移る」) は chromium でしか確かめられない (次の指摘)。
  tasks ではこれらは 5.1 (最後) にだけあり、その前の 2.3 で `around`・`loadNewer`・`grow` の形を組み終える。作業ディレクトリの `CLAUDE.md` の「提案の出し方」は「確かめられる前提は、判断を求める前に確かめる (…実際の実行環境での実行)」としている。
  この環境では chromium の確認が走る (プロジェクトの記録に、2026-12-16 に browser-check が通ったとある。今回は走らせていない)
- 確かさ: tasks の順と design の記述は確かめた。位置合わせが実際に難しいかは未確認
- 放置した場合: 位置合わせや scroll の知らせの順が chromium で思ったとおりに動かないと、2.3 の composable の形 (`around` の後の `frozen` への移り、埋まらないときの読み足し) と spec を作り直すことになり、URL に出す `at` の意味も見直しになりうる。
  直すなら、試作で位置合わせだけを chromium で確かめるタスクを 0 に置く

### happy-dom では「URL を直す」移動を再現できず、DOM のテストは別の経路を通る

- 根拠: `cd test && node -e` で happy-dom の `Window` の `location.hash` を書き換えると、`hashchange` は出るが `popstate` は出なかった (`history.back()` では `popstate` が出た)。vue-router の hash history は `popstate` を聞く。
  vue-router 4.6.5 (`client-web/node_modules/vue-router/dist/vue-router.esm-browser.js:2615`) は、state の無い pop (アドレス欄で直した URL) をガードが取りやめたとき `routerHistory.go(-1, false)` で戻す。
  tasks 4.2 は spec message-note の「変えたまま別の件に移る」(URL を件 B に直して、確かめでやめる → URL は件 A のまま) を DOM のテストに置き、5.1 の browser-check にはこの場面が無い。spec message-timeline の「`at` が替わったら (戻る・進む、URL を直す)」も同じ
- 確かさ: happy-dom の振る舞いと vue-router のコードは確かめた。DOM のテストが `router.push` で代えるかは推測 (ほかに手段が見当たらない)
- 放置した場合: DOM のテストは push の取りやめ (URL を変えずに終わる) を確かめるだけで、本番で起きる「URL を直す → 戻す」経路は誰も確かめない。テストが通っても spec のシナリオは確かめていないことになる。
  直すなら、URL を直す場面を browser-check に足すか、DOM のテストで確かめるのは push だと spec か tasks に書く

### `useLink` の上書きの検査は、無い場合のための作り込みで、しかも spec と検査の中身が違う

- 根拠: `grep -rn provideWorkspaceId client-web/src` で、`provideWorkspaceId` を呼ぶのは `shell/WorkspacePage.vue` だけ (識別子を上書きする部品は今は無い)。
  Decision 3 は、横断検索の結果 (未実装、[5]) のために、`WorkspacePage.vue` が route の識別子を別の key でも provide し、`useLink` が「inject した識別子が route の識別子と違えば」setup で例外を投げる、とする。
  change の `specs/ui-plugin/spec.md` は「識別子を `provideWorkspaceId` で上書きした部品の中で呼ぶと…setup で例外を投げる」と、上書きしたこと自体を条件にしている。値で比べると、同じワークスペースの識別子で上書きしたとき、また setup の後で値が替わったときは例外にならない
- 確かさ: 上書きする部品が無いことは確かめた。値の比べ方は design の文から読んだ (実装は無い)
- 放置した場合: 「今のワークスペース」を渡す口が 2 つになり (`CLAUDE.md` の「1 つの判断は 1 箇所に閉じる」)、横断検索を作るときの形を今決めることになる。spec の書き方のとおりのテストは書けず、テストが通っても spec の文の一部を守らない。
  直すなら、検査を横断検索の画面を作るまで置かないか、値でなく provide した元で見分ける

### Migration Plan の「client-core は型の export だけ」が Impact と食い違う

- 根拠: design の Migration Plan は「保存するデータは変えない (client-core は型の export だけ)」。proposal の Impact と tasks 1.0 は、message の core の `getTimelineRange` に `side` を足す。今の呼び手は `client-web/src/ui/message/use-timeline.ts:87`、`client-web/scripts/check-page/check-page.ts:225`、`test/src/client-core/plugin/builtin/message.spec.ts`
- 確かさ: 確かめた
- 放置した場合: Migration Plan だけを読むと client-core の公開面が変わらないように見える。保存するデータは変わらないので、影響は記述の誤りにとどまる

### 書き直した長い note の差分が O(D²) の空間を使う

- 根拠: Decision 7 は Myers の差分を「手数ごとの配列を残して経路をたどる素直な形。空間は O(D²)」とし、共通の祖先が無いときだけ差分を省く。祖先がある場合に片方が数千行を書き直すと、D は書き直した行の数の 2 倍程度になる
- 確かさ: 推測 (note の行数と書き直しの量は分からない。計っていない)
- 放置した場合: 長い note を大きく書き直した後の「競合をまとめる」で、画面のスレッドのメモリと時間が目に見えて増えうる。戻せる (`merge.ts` の 1 か所) ので、重さは小さい

### architecture.md の確定した判断からの離れが、戻せる判断の一覧に無い

- 根拠: `document/architecture.md` の「1 件の開き方 (view) と thumbnail」は「1 件の画面は開ける type を列挙し、type ごとに既定を決める」、「ルーティングと URL」は形の例 `#/w/<server>/<ws>/r/<recordId>?as=note`。
  design の Decision 2 は外枠の表 (type → 画面 1 つ) にし、Non-Goals で `?as=` を外す。`r/<type>/<id>` は `document/backlog.md:285` で 2026-11-14 に決めたとおりで、architecture.md の例のほうが古い。
  design の「戻せる判断の一覧」には、`window.confirm`・25 件・印の書き方・`target` しか無い
- 確かさ: 確かめた
- 放置した場合: 戻せる判断なので害は小さいが、architecture.md の判断を変えたことがユーザーの見る一覧に出ない。tasks 5.3 は「ルーティングと URL」を直すと書くが、`?as=` の例を消すかどうかは書いていない

## ユーザーが判断すべきなのに、design に載っていない点

- ふだんの chat の画面で、下端に戻っても追従に戻らなくなること (上の 1 つ目の指摘)。「判断する点」の 6 に項目はあるが、中身が実際の振る舞いと違う
- 2026-11-14 にユーザーと決めた「宣言したプラグインがハンドルに無いワークスペースでは…リンクも出さない」(`document/backlog.md` の「決めた未決事項 (2026-11-14…)」) を、この change では作らないこと。Non-Goals にはあるが、ユーザーと決めたことを後に回す判断として載っていない。
  今は chat と note が同じ組 (message・tag) を宣言するので、出したリンクの先が使えないことは起きない (戻せる)

## 確かめられなかったこと

- 実装が無いので、型検査・テスト・browser-check は走らせていない。chromium での `at` の位置合わせ、`beforeunload` の dialog、アドレス欄で URL を直したときの取りやめは確かめていない
- vue-router のガードの振る舞い (同じ route record の中の移動が update のガードに来ること、state の無い pop の取りやめで `go(-1)` すること) は、vue-router 4.6.5 のコードを読んで確かめただけで、動かしてはいない
- `test/src/script/mutate.ts` に client-web のファイル (`merge.ts`・`use-note.ts`) を渡したときに動くか、どれだけ時間がかかるか (1 件ごとに DOM のテストを含む全体を走らせる) は確かめていない
- `findMergeBase` と `proposeMerge` の合わせ方 (3 つ以上の heads、共通の祖先が複数) が実際の note で妥当な案を出すかは、design のとおり未確認
