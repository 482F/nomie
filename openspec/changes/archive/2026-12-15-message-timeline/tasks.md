# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。
新しい依存は足さない。足す必要が出たら、名前を挙げてナンさんの承認をもらってから入れる。

## 0. 前提の確認

- [x] 0.1 DOM のテストで、同じ中継サーバに 2 つ目の本体の側 (Worker) をつなぎ、1 つ目が作ったワークスペースに参加して、片方の投稿がもう片方に同期されることを確かめる (spec message-timeline の「別の端末」のシナリオの前提)。
      今の `helper/dom.ts`・`host-worker.ts` で足りなければ、参加の口を足す。
      確かめ: `test/src/helper/dom.dom.spec.ts` に 2 台の同期のテストを足して通ること
      - 結果: 今の `helper/dom.ts` の `startHost` を 2 つ立てて足りた (参加の口は足していない)
- [x] 0.2 node の project で、`helper/vue.ts` の部品から `useWorkspace` を使い、切り離した端末 (`helper/c2c.ts` の `disconnect`) の投稿を後から届けられることを確かめる
      (spec message-timeline の「途中に入った投稿」「500 件の範囲の途中に届く」は、DOM の Worker に切り離す口が無いので、`useTimeline` の水準でここで確かめる)。
      確かめ: 試しのテストで、切り離した端末の投稿が、つなぎ直した後に部品の側の `watch` に届くこと (試しのテストは消す)
      - 結果: 届いた。試しのテストは消さずに `use-timeline.spec.ts` の「途中に届く」のテストの形にした (`createWorkspace(server).createClient` で作った端末を、つなぐ → 切る → 投稿 → つなぐ)

## 1. core の読み取り

- [x] 1.1 `client-core/src/plugin/builtin/message/index.ts` に `getTimelineRange({ from, to, limit })` を足す (Decision 4)。
      確かめ: `test/src/client-core/plugin/builtin/message.spec.ts` に spec builtin-message の「timeline の範囲の読み取り」のすべてのシナリオを足す。
      範囲の比べ方を片側だけ開いた区間に変えると落ちることを確かめて戻す

## 2. UI プラグインの仕組み

- [x] 2.1 `client-web/src/ui/define-ui.ts` に `defineUi`・`implement`・`target` と composable (`usePlugins`・`useWatch`・`useParams`・`useCurrentUser`) を置く (Decision 1・3)。
      `target` は `shell/url.ts` の行き先の型を返す。キャストは、型の上で言えないところだけに絞り、その理由を書く。
      確かめ: `pnpm run type-check` が通ること、spec ui-plugin の「宣言していない画面と引数」の 3 つを一時的に書くと落ちること
      - 結果: `target('nope')`・`target('timeline', { x })`・`useParams('nope')`・`implement({})` を一時的に書くと、どれも型エラーになった (消した)。
        `provideScreen` は作らなかった (画面の置き場所が route から読むので要らない)。キャストは使っていない
- [x] 2.2 `client-web/src/shell/ui-plugins.ts` に `registerUiPlugins` を置き、既定の画面を `url.ts` から移して登録の `target` で書く。`ScreenHost.vue` を置き、`WorkspacePage.vue` から使う (Decision 2)。
      lint: `*.dom.spec.ts` の import の許す一覧に `@nomie/client-web/src/ui/` を足す。
      確かめ: `test/src/client-web/ui/ui-plugins.spec.ts` で spec ui-plugin の「予約語と重なり」と「行き先」、
      `test/src/client-web/ui/define-ui.dom.spec.ts` で spec ui-plugin の「識別子で引く」「ワークスペースの外で呼ぶ」「URL の引数」「変化で読み直す」「外れたら止める」「引数が変わると始め直す」、
      `test/src/client-web/ui/screen-host.dom.spec.ts` で「読み込んでいないワークスペース」「別のワークスペースに移る」、spec ui-shell の「見つかる」「登録していない画面」。
      ui-shell の既存の DOM のテストが通ること
      - 結果: composable のテストは、DOM の描画を見ないので node の project の `test/src/client-web/ui/define-ui.spec.ts` に置いた (`define-ui.dom.spec.ts` は作らなかった)。
        読むたびに求めることを確かめるテスト (2 回目の読み直しでも例外になる) を足し、そのために `usePlugins` と `useParams` を Vue の computed から、読むたびに求める値に変えた
- [x] 2.3 補完のテスト `test/src/client-web/ui/define-ui.completion.spec.ts` を置く。
      確かめ: spec ui-plugin の「補完」に挙げたすべての位置で、期待する候補が含まれること

## 3. timeline の画面

- [x] 3.1 `client-web/src/ui/message/` に `use-timeline.ts`・`use-timeline-scroll.ts`・`use-post-form.ts`・`TimelineScreen.vue`・`TimelineItem.vue`・`PostForm.vue`・`index.ts` を置き、登録に足す (Decision 5〜8)。見た目は最小にし、後から替えやすくする。
      部品の先頭と architecture.md に、スクロールの配置の前提 (1 つの要素・通常の並び・`overflow-anchor: none`) を書く。
      確かめ: `test/src/client-web/ui/message/use-timeline.spec.ts` (node の project) で、最新の 50 件・読み足し・古い件の有無を読み直しのたびに確かめ直すこと (空で開いた後に 60 件が同期される)・500 件の上限 (読み足しと途中に届く件の両方で新しい側を落として新着に数えること)・`growLatest`・追従・新着の数え方 (100 件以上)・途中に入った件・読み足しの結果を形の変化の後に捨てることを、
      `use-post-form.spec.ts` で、空白だけの本文・送る間・成功・失敗する `send` で理由と本文が残ることを、
      `test/src/client-web/ui/message/timeline.dom.spec.ts` (同じ中継サーバに 2 つ目の本体の側をつなぐ) で spec message-timeline の残りのシナリオを確かめる (「送れない」は `use-post-form` のテスト、「途中に入った投稿」「500 件の範囲の途中に届く」は `use-timeline` のテスト)。
      スクロールの位置は happy-dom では測れないので、4.1 のブラウザで確かめる
      - 結果: `TimelineScreen.vue` が q で出し分け、一覧と投稿欄は `TimelineView.vue` に分けた (q が合わない画面で timeline を読まないように)。
        DOM のテストは要素の寸法を差し替えて判定の筋道を試し、位置を戻す関数 (`findAnchor`・`restoreAnchor`) は単体でも試した
- [x] 3.2 変異: 範囲の両端を含むこと・`limit` で新しい側を取ること・古い件の有無を確かめ直すこと・500 件の上限 (落とす側)・読み足しの結果を形の変化の後に捨てること・見えていた最上の件の位置を保つこと・`to` で固めること・新着の上限・追従の判定・送るキーの判定 (Ctrl/Cmd と変換中)・空白だけの本文の検査・失敗で本文を残すこと・`useWatch` の停止・始め直しで前の値を残すこと・ハンドルが替わると付け直すこと、をそれぞれ外すとテストが落ちることを確かめて戻す。
      確かめ: 外したときに落ちたテストの名前をこのタスクの下に書く
      - 結果: 20 件すべてで、テストが落ちた (下の名前)。「範囲の両端を含む・limit で新しい側を取る」は message の spec のテスト、
        「見えていた最上の件の位置・追従の判定・埋まらないとき」は timeline の DOM のテスト、ほかは composable のテスト。
        「読み足しで上限を超えたら to を動かす」は、外しても落ちなかったので、その処理を消した (上限で新しい側を落とすのは読み直しの 1 か所で足りる。Decision 5)
        - 範囲の下端を含まない: 「両端のカーソルの message を含めて、古い順に返る」・「範囲が limit より多ければ、古い側の limit 件が返る」・「作成時刻が範囲の途中の message を受信すると、同じ範囲の読み直しに含まれる」
        - 範囲の上端を含まない: 「両端のカーソルの message を含めて、古い順に返る」・「作成時刻が範囲の途中の message を受信すると、同じ範囲の読み直しに含まれる」・「削除した message のカーソルも、範囲の端として使える」
        - 範囲の limit で新しい側を取る: 「両端のカーソルの message を含めて、古い順に返る」・「範囲が limit より多ければ、古い側の limit 件が返る」・「作成時刻が範囲の途中の message を受信すると、同じ範囲の読み直しに含まれる」・「削除した message のカーソルも、範囲の端として使える」
        - 古い件の有無を確かめ直さない (前の値を残す): 「止めている間は、上端で前の 50 件を読み足す。古い件が無くなれば読み足さない」・「後から同期された投稿は、作成時刻が範囲に入れば途中に描いて新着に数えず、表示中の最古より古ければ、また読み足せるようになる」
        - 読み直しで上限を超えたら古い側を落とす: 「表示は 500 件までで、読み足しで超えたら新しい側を描かずに新着として数える」・「範囲の途中に件が届いて 500 件を超えても、新しい側を描かずに新着として数え、古い側を動かさない」
        - 読み足しの結果を形の変化の後にも使う: 「読み足しの間に追従へ戻れば、届いた結果を捨てる」
        - to で固めない (範囲の後も読む): 「追従している間は、加わった件を描く。止めると表示中の範囲の後を描かずに新着として数え、新着を見せると追従に戻る」・「下端を離れると新着を描かずに「新着 N 件」を出し、押すと新着を描いて下端に戻る。上端で読み足しても、読んでいた件は同じ位置に残る」
        - 新着の上限を 101 にする: 「追従している間は、加わった件を描く。止めると表示中の範囲の後を描かずに新着として数え、新着を見せると追従に戻る」
        - 見えていた最上の件の位置を戻さない: 「下端を離れると新着を描かずに「新着 N 件」を出し、押すと新着を描いて下端に戻る。上端で読み足しても、読んでいた件は同じ位置に残る」・「止めている間に前の件が削除されても、読んでいた件は同じ位置に残り、読んでいた件が消えればその次の件を置く」
        - 消えた最上の件の次の件を使わない: 「同じ描き直しで最上の件が消え、上に件が足されても、その次に新しい件を同じ位置に置く」
        - 追従の判定をしない (いつも追従): 「下端を離れると新着を描かずに「新着 N 件」を出し、押すと新着を描いて下端に戻る。上端で読み足しても、読んでいた件は同じ位置に残る」・「止めている間に前の件が削除されても、読んでいた件は同じ位置に残り、読んでいた件が消えればその次の件を置く」
        - 埋まらないときに件数を増やさない: 「開くと最新の 50 件を描いて下端に合わせ、描いた件でスクロールできない間は、埋まるまで件数を 50 ずつ増やす」
        - Ctrl/Cmd を見ない: 「Ctrl+Enter か Cmd+Enter で送り、Enter だけや変換中は送らない」・「ログインしていなければ「ログインして投稿」を出し、ログインすると投稿欄を出す。Ctrl/Cmd+Enter で送り、Enter だけや変換中は送らない」
        - 変換中 (isComposing) を見ない: 「Ctrl+Enter か Cmd+Enter で送り、Enter だけや変換中は送らない」・「ログインしていなければ「ログインして投稿」を出し、ログインすると投稿欄を出す。Ctrl/Cmd+Enter で送り、Enter だけや変換中は送らない」
        - 変換中 (keyCode 229) を見ない: 「Ctrl+Enter か Cmd+Enter で送り、Enter だけや変換中は送らない」・「ログインしていなければ「ログインして投稿」を出し、ログインすると投稿欄を出す。Ctrl/Cmd+Enter で送り、Enter だけや変換中は送らない」
        - 空白だけの本文を送る: 「空白だけの本文は送らない」
        - 失敗しても本文を空にする: 「失敗したら理由を出して本文を残し、次に送るときに理由を消す」
        - useWatch を部品が外れても止めない: 「useWatch は変化で読み直し、引数とワークスペースの替わりで購読し直し、部品が外れたら止める」
        - 始め直しで前の値を消す: 「useWatch は変化で読み直し、引数とワークスペースの替わりで購読し直し、部品が外れたら止める」・「止めている間は、上端で前の 50 件を読み足す。古い件が無くなれば読み足さない」・「読み足しの間に追従へ戻れば、届いた結果を捨てる」・「表示は 500 件までで、読み足しで超えたら新しい側を描かずに新着として数える」
        - ハンドルが替わっても画面を付け直さない: 「別のワークスペースに移ると、画面の部品を付け直し、そのワークスペースの件を描く」

## 4. ブラウザと仕上げ

- [x] 4.1 `client-web/scripts/browser-check.ts` に timeline の場面を足す: 60 件を開いて下端に合うこと、上端で読み足して位置が保たれること、上にいる間の新着の表示と押したときの移動、投稿 (Ctrl+Enter) と追従、変換中は送らないこと、上に読み進めている間に途中の件・編集・削除が届いても読んでいる件が動かないこと、要素が埋まらない高さで開いて追従すること (chromium)。
      あわせて、1,000 件のワークスペースで、最新の 50 件と 500 件の範囲を読み直す時間を測る (本番と同じ sqlite-wasm・OPFS・境の向こう。「ユーザーが判断する点」の 4)。
      確かめ: `node client-web/scripts/browser-check.ts --only timeline` が通ること、測った時間をこのタスクの下に書くこと、画面の写真を 1 枚残す
      - 結果: 通った (場面「timeline の画面 (スクロール・新着・投稿)」と「1000 件の message の timeline の読み直しの時間」)。chromium はこのサンドボックスでも起動した。
        - 読み直しの時間 (headless chromium・sqlite-wasm・OPFS・境の向こう、1,000 件、5 回ずつ、2 回走らせた): 最新の 51 件 13, 22, 13, 16, 18 ms / 13, 10, 8, 7, 7 ms、
          500 件の範囲 51, 53, 42, 39, 48 ms / 39, 40, 32, 28, 33 ms。上限の 500 件と 1 回に読む 50 件は変えない
        - 見つけて直したもの: 読み足し中の表示 (「古い件を読んでいます」) を一覧の中に置いていたので、出たときと消えたときにその高さの分だけ件が飛んだ。
          一覧の外に重ねて出すようにし、配置の前提に「一覧の中には件だけを置く」を足した (`TimelineView.vue` の先頭と architecture.md)
        - 見つけて直したもの: 一覧の外枠に位置指定 (`position: relative`) を置いたら、外枠のログインのダイアログ (open 属性で開くモーダルでないもの) がその下に隠れて押せなくなった。
          ダイアログを手前に出した (`LoginDialog.vue` の `z-index`)
        - 「範囲の途中に届く件」は、別の端末を切り離す口がブラウザの確認に無いので、`use-timeline.spec.ts` (node) でだけ確かめた。編集で高さが変わる件と削除は、ブラウザで読んでいる件が動かないことを確かめた
        - 変換中は、headless で IME を動かせないので、`isComposing` を持つキーの出来事を作って送らないことを確かめた (実際の IME では確かめていない)
        - 画面の写真: `/mnt/project-files/nomie-patches/message-timeline-browser.png` (`--screenshot <パス>` で保存する)
- [x] 4.2 `document/architecture.md` の UI 側のプラグインの節・DI と Vue の節 (composable が今の状態に追従すること)・「変更の通知」の timeline の行 (新着は末尾に足さず数える)・スクロールの配置の前提と、
      `document/backlog.md` の [3]-4-3 と [5] の「各件を type で振り分けて描く作りにしてある」(この change では作らない) を、実装に合わせて直す。
      確かめ: 書いた内容が実装と合っていること (読み返す)
- [x] 4.3 `pnpm run check` と `pnpm --filter @nomie/client-web run build` が通ること。change を archive し、`openspec validate --all` が通ること
      - 結果: check は 757 件のテストを含めて通った。build も通った。archive の後、新しい spec (ui-plugin・message-timeline) の Purpose を書き、`openspec validate --all` は 24 件すべて通った
