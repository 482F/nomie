# Review

## 結論

直してから進める。作る要求の上限時間の spec (「接続が確立していれば終える」) をそのまま実装すると、上限の後に確立した接続が残る。spec のシナリオ (上限を短くする) では、導出の時間のせいで接続が終わらない (写しで確かめた)。
また、URL の lint を別の設定として足すと、client-web/src の動的な `import()` の禁止が黙って外れる (写しで確かめた)。前回までの指摘は、ほかは直っている (末尾の参考)。

## 指摘

### 作る要求の上限時間が、上限の後に確立した接続を終えない。上限を短くしたシナリオは、上限が導出の時間より短いと成り立たない

- 根拠: spec workspace-handle の追加 (specs/workspace-handle/spec.md:9) と design.md:32・224・228 は「上限が過ぎたら reject し、**接続が確立していれば**終える」。
  pinipi の `connect` は、握手の前に `deriveWorkspaceSecrets` (PBKDF2 600,000 回。`pinipi/client/src/workspace-secret.ts:21`) を行う。`c2c.connected` は握手の後に真になる (`pinipi/client/src/communicator/interface.ts:395-440`)。
  上限の時点で確立していなければ何もしないので、その後で `connect` が決着すると、今の関数の続き (`loginServer`) が応答しないサーバを待ち続け、`finally` に届かない。
  写し (`/tmp/critic4/zz-workspace-t.ts`。design の文のとおり、`Promise.race` と「上限の時点で `c2c.connected` なら `hac.abort()`」で書いた形) を、握手を終えて要求に応答しないサーバに対して `node /tmp/critic4/late.mjs <上限>` で動かした結果:
  - 上限 100ms: 123ms に `ResultUnknownError` で reject し、上限の時点で `connected: false`。4 秒後もサーバ側の接続が開いたまま (`openAfter4s: 1`)
  - 上限 3000ms: 上限の時点で `connected: true`。接続は終わった (`openAfter4s: 0`)
- 確かさ: 確かめた (Node で実行した)。ブラウザでの導出の時間は測っていない
- 放置した場合: シナリオ「応答しないサーバ」の「上限時間を短くして」で導出より短い値を選ぶと、テストが落ちる。導出より少し長い値を選ぶと、導出の時間 (`test:yield` や変異テストで負荷が変わる) 次第で揺れるテストになる。
  本番でも、握手が 30 秒の後に終わり、その後のサーバが応答しないと、Decision 10 が避けるとした「本体の接続と要求が残る」が起きる。
  直し方: 上限の後に `connect` が決着したら、その接続を終えて続き (ログイン・作る要求) を送らない、と spec と design に書く (確立していない間に上限が来たことを、`connect` の後で見る)

### URL の lint を別の設定に置くと、client-web/src の動的な `import()` の禁止が外れる。テンプレートの式と kebab-case の `router-link` も落とさない

- 根拠: `eslint.config.ts:220-233` は `client-web/src/**/*.{ts,vue}` に、`restrictImports` で `no-restricted-syntax` (動的な `import()` の禁止) を置いている。
  design.md:106-107 と tasks.md:38 の URL の規則も `no-restricted-syntax` だが、既存の規則と並べることを書いていない (dom 用の lint (design.md:202) にはその注意がある)。
  写し (`/tmp/critic2`) で、`client-web/src` (url.ts・router.ts を除く) に URL の規則だけを持つ設定を足した。`router.push('/w/a/b/…')` と `await import('@pinipi/client/communicator/websocket.ts')` を書いたファイルを lint すると、URL の 1 件だけが落ち、`import()` は通った (足す前は `import()` が落ちる)。
  また、`vue/no-restricted-static-attribute` (`element: 'RouterLink'`) と script の `no-restricted-syntax` を置いた写しで `.vue` を lint した。`<RouterLink to="/w/a/b">` と script の `router.push('/w/…')` は落ちた。
  `<router-link to="/w/a/c">`・`<RouterLink :to="'/w/a/d'">`・`@click="router.push('/w/a/e')"` は通った (`no-restricted-syntax` はテンプレートの式を見ない)
- 確かさ: 確かめた (写しで `eslint` を実行した)
- 放置した場合: tasks の 3.3 の確かめ (URL の違反が落ちること) は通る。一方で、client-web の画面が pinipi のクライアントや sql-store を `import()` しても、lint が落とさなくなる (web-host の spec の「本体の側を import するのは本体の Worker の入口だけ」の守りが黙って弱まる)。
  URL の規約は、テンプレートに書いた形で抜ける。直し方: 既存の client-web/src の設定の `no-restricted-syntax` に URL の selector を並べ、url.ts・router.ts は import の規則だけの設定に分ける。テンプレートには `vue/no-restricted-syntax` を使い、`element` に `router-link` も足す

### DOM のテストの「作れたか分からない」に使う、作る要求で接続を切るサーバに、DOM のテストから届く道が無い

- 根拠: design.md:227 は、画面の DOM のテストで `startDroppingServer` を使うとする。`startDroppingServer` は `test/src/helper/terminal.ts:48` にある。
  一方、design.md:200-201 と tasks.md:23 は、`*.dom.spec.ts` と `helper/dom.ts` が import できる test の helper を `helper/dom.ts` だけにする。
  Worker に渡す設定 (design.md:196「中継サーバの番号、最初に作っておく登録」) にも、Worker への指示 (`close`・`end`) にも、このサーバを立てて URL を返す口は無い
- 確かさ: 確かめた (design と helper を読んだ)
- 放置した場合: 実装の途中で、Worker の設定に足すか、`helper/dom.ts` に同じサーバを写すか、lint に例外を足すかを、design に無いまま決めることになる (写すと、同じ定義が 2 か所になる)。
  直し方: Worker の設定に「接続を切るサーバを立てる」を足し、その URL を Worker から返す、と Decision 8 に 1 行足す

### DOM のテストの「許可の一覧」の中身が、拒む一覧と許す一覧の混ざりで、そのままでは書けない

- 根拠: design.md:200 は「許可の一覧で縛る: client-web の画面と同じ一覧 (`webUiPatterns`)、`vitest`、`@vue/test-utils`、test の helper は `helper/dom.ts` だけ」とする。
  `webUiPatterns` (`eslint.config.ts:89-100`) は拒む一覧で、`@pinipi/server`・`node:sqlite`・sql-store 以外の `@my/util` を拒まない。拒む一覧として足し合わせると、tasks.md:25 が落ちるとした `@pinipi/server` の import は通る。
  許す一覧として書くと、`helper/dom.ts` が使う `node:worker_threads` と `node:url` (design.md:199)、`vue`・`vue-router`・client-web の module が一覧に無い
- 確かさ: 確かめた (規則と design を読んだ)。規則を書いて走らせてはいない
- 放置した場合: tasks の 2.2 の確かめで `@pinipi/server` が通ることに気づいて直すことになる (気づけば実害は無い)。`helper/dom.ts` に `node:` を許すと、同じ設定を当てる `*.dom.spec.ts` も `node:sqlite` などを import できる。
  直し方: 許す一覧を具体的に書き、`node:` は `helper/dom.ts` だけに許す (spec ファイルと helper で設定を分ける)

### design の Decision 9 の「画面の側から使う」が、直した web-host の spec と違うことを確かめるとしている

- 根拠: design.md:217 は「『画面の側から使う』は、`#/` の一覧が描かれること・持続化のログ・本体の Worker を確かめる」とし、開くのは新しいシナリオ「画面から開く」とする。
  直した spec (specs/web-host/spec.md:10-13) の「画面の側から使う」は「中継サーバを立て、`#/` の開くフォームから開き、外枠が接続済みになる」。tasks.md:45 は spec の側に合っている
- 確かさ: 確かめた (文書を読んだ)
- 放置した場合: design のとおりに書くと、dev の「画面の側から使う」で接続済みを確かめず、spec のシナリオが確かめられないまま残る

## ユーザーが判断すべきなのに、design に載っていない点

無い。

## 確かめられなかったこと

- WebKit (Tauri の webview・Safari) と Firefox の hash history での `%2F` などの往復 (design も未確認としている)
- ブラウザでの PBKDF2 の導出の時間 (1 つ目の指摘が本番で起きる幅)
- DOM のテストの Worker の中で `helper/c2c.ts` (vitest を import する) を読むことを、vitest の子プロセスの中から確かめること (素の Node では前回確かめた)
- happy-dom の hash history での往復と、外枠の各画面の DOM のテスト (依存を入れていないので組み立てていない)
- 参考 (確かめて問題が無かったこと):
  - 前回までの指摘のうち次のものは、design・spec・tasks で直っている: 外す確認の文言、`createWorkspaceOnServer` の上限を決めたこと (握手の途中は backlog に送り、spec を「確立していれば」に狭めた)、
    web-host の spec の書き換え (MODIFIED の本文は元の要件と同じで、シナリオだけ替わる)、pinipi と tsutil の型検査の記述、tasks の番号、URL の lint を置くこと、空の区間、開いていない画面のフォームが移らないこと、
    `AlreadyOpenError` の `workspaceKey`、プラグインの組の判断、`verbatimModuleSyntax` の追加
  - spec workspace-handle の MODIFIED は、元の要件に上限の 1 文と 1 シナリオを足しただけ (diff で確かめた)。spec ui-workspace の MODIFIED の見出しは元と同じ
  - 写しで、vitest 4.0.18 の `projects` (node と dom) を置き、node の project の setup ファイルで `'window' in globalThis` なら投げる形にした。
    先頭に `// @vitest-environment happy-dom` を書いた node の project の spec は setup で落ち、`*.dom.spec.ts` は happy-dom で動いた
  - client-web の `tsconfig.app.json` は、既に `erasableSyntaxOnly` と `@vue/tsconfig` (`verbatimModuleSyntax`) で `.vue` を検査している。lib の tsconfig で `.vue` に同じ設定を当てても、新しい種類の誤りは出ないと見込む (lib の tsconfig は作っていない)
  - vue-router 4.6.5 の memory history で、名前 `.`・`..`・`a%zz`・`+&=` とサーバ `[::1]:8080` も往復した (`/tmp/vrproto/p2.mjs`)

## 対応 (書いた側)

3 回目の点検の指摘 5 件は、どれも直し方が根拠から決まるので、ユーザーに聞かずに直した:
上限の後で確立した接続を終える (spec workspace-handle にシナリオを足した)、URL の lint を既存の `no-restricted-syntax` に並べてテンプレートは `vue/no-restricted-syntax` で見る、
Worker の設定で接続を切るサーバを立てる、DOM のテストの lint を許す一覧で書く (spec と helper で分ける)、Decision 9 を web-host の spec に合わせる。
1 回目と 2 回目の点検は /tmp/review-1.md・/tmp/review-2.md (作業メモに要点を写した)。
