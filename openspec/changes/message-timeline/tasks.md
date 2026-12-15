# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。
新しい依存は足さない。足す必要が出たら、名前を挙げてナンさんの承認をもらってから入れる。

## 1. core の読み取り

- [ ] 1.1 `client-core/src/plugin/builtin/message/index.ts` に `getTimelineRange({ from, to? })` を足す (Decision 4)。
      確かめ: `test/src/client-core/plugin/builtin/message.spec.ts` に spec builtin-message の「timeline の範囲の読み取り」のすべてのシナリオを足す。
      範囲の比べ方を片側だけ開いた区間に変えると落ちることを確かめて戻す
- [ ] 1.2 1000 件の message で、`getTimelineRange` で 50 件と 1000 件を読む時間を測る (index が無いので、読み直しの重さを知る。Risks)。
      確かめ: 測った値をこのタスクの下に書く

## 2. UI プラグインの仕組み

- [ ] 2.1 `client-web/src/ui/define-ui.ts` に `defineUi`・`implement`・`provideScreen` と composable (`usePlugins`・`useWatch`・`useParams`・`useCurrentUser`) を置く (Decision 1・3)。
      `target` は `shell/url.ts` の行き先の型を返す。キャストは、型の上で言えないところだけに絞り、その理由を書く。
      確かめ: `pnpm run type-check` が通ること、spec ui-plugin の「宣言していない画面と引数」の 3 つを一時的に書くと落ちること
- [ ] 2.2 `client-web/src/shell/ui-plugins.ts` に `registerUiPlugins` を置き、既定の画面を `url.ts` から移して登録の `target` で書く。`ScreenHost.vue` を置き、`WorkspacePage.vue` から使う (Decision 2)。
      lint: `*.dom.spec.ts` の import の許す一覧に `@nomie/client-web/src/ui/` を足す。
      確かめ: `test/src/client-web/ui/ui-plugins.spec.ts` で spec ui-plugin の「予約語と重なり」と「行き先」、
      `test/src/client-web/ui/define-ui.dom.spec.ts` で spec ui-plugin の「変化で読み直す」「外れたら止める」「引数が変わると始め直す」「画面の外で呼ぶ」「URL の引数」、
      `test/src/client-web/ui/screen-host.dom.spec.ts` で「読み込んでいないワークスペース」「別のワークスペースに移る」、spec ui-shell の「見つかる」「登録していない画面」。
      ui-shell の既存の DOM のテストが通ること
- [ ] 2.3 補完のテスト `test/src/client-web/ui/define-ui.completion.spec.ts` を置く。
      確かめ: spec ui-plugin の「補完」に挙げたすべての位置で、期待する候補が含まれること

## 3. timeline の画面

- [ ] 3.1 `client-web/src/ui/message/` に `use-timeline.ts`・`use-timeline-scroll.ts`・`TimelineScreen.vue`・`TimelineItem.vue`・`PostForm.vue`・`index.ts` を置き、登録に足す (Decision 5〜8)。見た目は最小にし、後から替えやすくする。
      確かめ: `test/src/client-web/ui/message/use-timeline.spec.ts` で、最新の 50 件・読み足し・先頭に届く・追従・新着の数え方 (100 件以上)・途中に入った件を、
      `test/src/client-web/ui/message/timeline.dom.spec.ts` (同じ中継サーバに 2 つ目の本体の側をつなぐ) で spec message-timeline のすべてのシナリオを確かめる。
      スクロールの位置は happy-dom では測れないので、4.1 のブラウザで確かめる
- [ ] 3.2 変異: 範囲の両端を含むこと・`to` で固めること・新着の上限・追従の判定・変換中の Enter の判定・空白だけの本文の検査・失敗で本文を残すこと・`useWatch` の停止・始め直しで前の値を残すこと・ハンドルが替わると付け直すこと、をそれぞれ外すとテストが落ちることを確かめて戻す。
      確かめ: 外したときに落ちたテストの名前をこのタスクの下に書く

## 4. ブラウザと仕上げ

- [ ] 4.1 `client-web/scripts/browser-check.ts` に timeline の場面を足す: 60 件を開いて下端に合うこと、上端で読み足して位置が保たれること、上にいる間の新着の表示と押したときの移動、投稿と追従、変換中の Enter (chromium)。
      確かめ: `node client-web/scripts/browser-check.ts --only timeline` が通ること、画面の写真を 1 枚残す
- [ ] 4.2 `document/architecture.md` の UI 側のプラグインの節と、`document/backlog.md` の [3]-4-3 を、実装に合わせて直す。
      確かめ: 書いた内容が実装と合っていること (読み返す)
- [ ] 4.3 `pnpm run check` と `pnpm --filter @nomie/client-web run build` が通ること。change を archive し、`openspec validate --all` が通ること
