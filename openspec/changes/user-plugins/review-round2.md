# Review

## 結論

ユーザーの判断が要る。端末の外に残る判断 (ユーザーのプラグインの名前とビルトインの名前の空間) と、承認済みの案から変えた点が「ユーザーが判断する点」に載っていない。あわせて、proposal と design が端末固有の DB の形式について逆のことを書いており、つながないワークスペースの守り方 (`local://` の文字列) にも穴があるので、直してから進める。

## 指摘

### proposal と design が、端末固有の DB の形式が変わるかどうかで食い違う

- 根拠: `proposal.md:36` は「`internal-tables.ts` (登録の表に列。端末固有の DB の形式が変わるので、今のワークスペースは「登録を読めない」項目になる)」。`design.md:6` は「端末の DB の形式も…変えない。だから暫定で進め」、`design.md:125` は「登録の表の形式は変えない」、`tasks.md` の 2.3 は「`internal-tables.json` が変わらないこと」
- 確かさ: 確かめた
- 放置した場合: proposal だけを読んだユーザーは、今の登録がすべて読めなくなると思って承認する (またはその逆)。design の「暫定で進めてよい」の根拠 (`design.md:6`) が、どちらの文書を信じるかで変わる

### つながないワークスペースを `local://` の文字列で表すと、守る場所が決まっておらず、ほかの入口から同じ状態を作れる

- 根拠:
  - 作業ディレクトリの `CLAUDE.md` の「撤回しやすくつくる」は「文字列の一致での結びつき」を避けるとし、「互換性と差分の大きさは今はコストにならず」とする。`design.md:131` は、列を足す案を「すべての登録が読めなくなる」を理由に退けている
  - 接続を試すかどうかを決めているのは端末の層ではなく `client-core/src/workspace.ts:73-83` (`connectionSettingsOf`) と `:463-466`。パスワードが null のときだけ接続しない。`design.md:126` の「パスワードは空の文字列で保存」だと null にならず、`openWorkspace` は `local://…` に `c2c.connect` を試し、失敗 (段階 `connect`、`retrying: true`) で接続し直し続ける。design が `isLocalServerUrl` を使う側に挙げているのは「端末の層と画面」だけ (`design.md:125`) で、`workspace.ts` も、その接続し直しの道も挙げていない
  - `openspec/specs/workspace-handle/spec.md:191-193` は接続の状態を「接続中・接続済み・失敗・切断・閉じた」とし「開いた直後は接続中」とする。design は状態「つながない」を足すが、Modified Capabilities に `workspace-handle` が無く、delta も無い
  - 開くフォームと `changeConnection` は、サーバの URL の scheme の後が空かどうかしか見ない (`client-web/src/shell/url.ts:47-51`、`openspec/specs/ui-shell/spec.md:109-113`)。利用者が `local://x` を入れて開く・接続の設定を `local://…` に変える、を拒む要件が design と specs に無い。通れば、本物のワークスペースが「つながない」に変わるか、ID がフォルダの ID でない「つながない」登録ができる
  - `serverSegment` は scheme を落とす (`url.ts:42-45`)。URL の区間だけから「つながない区間か」を見分ける方法が design に無い (`design.md:128` の「つながない区間の URL で項目が無ければ…見つからない」は、区間からは判定できない)。登録 (`terminal.ts:631` で key を作ってから `:643` でフォルダの ID を作る) の順も、`local://<ID>` に合わせて変える必要がある
- 確かさ: 確かめた (コードと spec。実装前なので、実際にどこで漏れるかは推測)
- 放置した場合: 「つながない」かどうかの判定を、作る口・開く口・接続の設定の変更・接続し直し・URL の探し方の各所に書くことになり、1 か所でも漏れると、型検査もテストも気づかない
- 直し方: 列を足して接続の設定を持たない型 (例: `server: null`) にすれば、接続する道が型で塞がる。列を足すと登録が読めなくなる件は、方針では足を止める理由にならない (ユーザーにそう示す)

### ユーザーのプラグインの名前が、ビルトインの名前と同じ空間にあり、同期する operation に残ることが判断の一覧に無い

- 根拠: ビルトインは `client-core/src/plugin/builtin/index.ts` の `tag`・`message`・`user` と索引の提供者 `searchable`・`text`・`blobRefs`。`client-web/src/host-side/run-host.ts` は `ensurePlugins: Object.keys(builtinPluginDefs)` で、ビルトインをすべての登録に足す。プラグイン名は operation と `getPluginNames` に載る (architecture.md の「導入していないプラグインの operation はやりとりしない」)。名前の規則は `definePlugin` に無い (`client-core/src/plugin/definer/index.ts:602` は未定義だけを見る)。manifest の `name` も「文字列」とだけある (`design.md:66`)
- 確かさ: 確かめた (コード)。下の結果は推測
- 放置した場合: 後でユーザーのプラグインと同じ名前のビルトインを足すと、そのビルトインがすべての登録に足され、ユーザーのプラグインの写しは「同じ名前の別の定義」で弾かれ、過去の operation は新しいビルトインの consume に渡って broken になる。同期しているワークスペースでは、ほかの端末のビルトインにも同じ名前で配られる。operation に残るので、名前を変えて逃げることはできない (architecture.md の「プラグイン名と type 名を変えない」)。あわせて、manifest の `name` はそのまま OPFS のディレクトリ名 (`/nomie/plugins/<名前>/`) になるが、ui だけの写しでは定義の名前との一致の検査も効かず、`/` などを含む名前を弾く要件が無い

### 写しの誤りで画面全体が使えなくなる場合が残り、Goals の「写しを直す画面が使えなくならない」を満たさない

- 根拠: `design.md:52` の Goal。Decision 5 は、ページが mount の前に写しの ui を `import()` し (`design.md:120`)、本体は用意の前に core を `import()` する (`design.md:113`)。失敗として扱うのは「読み込めない (例外)」だけ。今は `client-web/src/main.ts` がすぐに mount し、本体の用意の失敗は `ShellRoot.vue` が全体を差し替える
- 確かさ: 確かめた (design の文面とコードの流れ)。終わらない top-level await・無限ループ・大域を壊す副作用で止まることは、ES module の仕様からの推測
- 放置した場合: 終わらない top-level await を持つ ui は mount を止め、core は用意を止める。どちらも、写しを消す画面に届かない。直す手段は DevTools で OPFS を消すことになる。写しを読まずに起動する手段 (URL の印など) が design に無い

### 写しを更新したら戻す手段が無い。ユーザーが心配していた「ロールバック」に触れていない

- 根拠: `design.md:15` (写しは名前ごとに 1 つ。使い捨てで試すと本物でも動く)、`design.md:103` (前の版のフォルダは消す)。同じ版で body の形を変えた写しを入れると、開くときの照合は今の版より古い版の operation しか止めず (architecture.md の「DB ごとの形式の記録」)、作り直しの replay で m1 に合わない operation は broken になる (`openspec/specs/table-rebuild/spec.md:88`)
- 確かさ: 確かめた (設計と spec)。運用上の影響は推測
- 放置した場合: 誤った更新を入れて再読み込みすると、そのプラグインを使う本物のワークスペースが開けないか、過去の operation が broken になって見えなくなる。直すには前の版のファイルを自分で持っていて取り込み直すしかない。版のフォルダはすでにあるので、消さずに残せば戻すことはできる
- 付記 (推測): 版のフォルダの名前を中身の sha256 から作るので、同じ中身を取り込み直すと前の版と今の版が同じフォルダになり、「`current.json` を書いた後に前の版のフォルダを消す」をそのまま実装すると、今の版を消す。design と spec にこの場合の扱いが無い

### ユーザーのプラグインの形式の変化を落とす仕組みが、プラグインのリポジトリごとの規約になる

- 根拠: ビルトインの body の形の変化は nomie の `check` の m2 (`test/src/client-core/plugin/builtin/format-lock.spec.ts`) が落とす。ユーザーのプラグインは nomie の `check` の外で、`design.md:152` は「形式の固定 (m2) をサンプルにも置く」とするだけ。ワークスペース DB の形式の記録は type ごとに最新の版と body を持つ (`client-core/src/plugin-format.ts:17`、`client-core/src/db-format.ts:118-121`) ので、開くときに「同じ版で body が違う」を止めることはできるが、design はそれを検討していない
- 確かさ: 確かめた
- 放置した場合: サンプルを写して作った 2 つ目以降のプラグインで固定のテストを置き忘れると、版を上げずに body を変えた写しが通り、上の broken になる。architecture.md の「規約は型・テスト・実行時の検査で守る (作者が自分だけでも忘れる前提)」と食い違う

### 承認済みの案から変えた点が、変えたと書かれていない

- 根拠: 共有フォルダの `nomie-patches/user-plugins-proposal.md` (ユーザーが承認した案) と design を比べた
  - 案は「型だけのパッケージにする」「`@nomie/plugin-testing` を出す」。design は型だけのパッケージを作らず (`design.md:94`)、test の helper を `link:` で使う (`design.md:152`)
  - 案は「フォルダを選ぶ (File System Access)」「ローカルのフォルダから読み込んでいるときは、変化を見て読み込み直す」。design は `webkitdirectory` で写しを取り、見張らない (`design.md:105`)
  - 案は `ui.js (+ ui.css)`。design は CSS の入口を作らない (`design.md:70`)
  - 案は CSP を「web・Tauri PC・Android で同じ形」「開発時だけ ws:」。design は web だけで、本番でも `ws:` を許す (`design.md:20`、`:140`)
  - 案は「既存のワークスペースの写しから作ることもできる」。design は作らない (戻せる判断の一覧にはある)
- 確かさ: 確かめた
- 放置した場合: `design.md:4-12` は「承認済みの案から決まること」と書くので、ユーザーは承認した内容のまま進んだと読む。どれも戻せる判断だが、変えたと知らずに見過ごす

### 公開する API の版を決めるための守りが、名前の一覧だけで型の変化を落とさない

- 根拠: `design.md:95` は「入口から名前を消すか型を変えたら [apiVersion を] 上げる」、`design.md:96` の守る仕組みは「入口の export の名前の一覧を固定するテスト」だけ。型の変化を落とす仕組みも、置けない旨も書かれていない。manifest の `apiVersion` は作者が手で書く値で、ビルドに使った nomie の版と結びつける仕組みも無い
- 確かさ: 確かめた (design の文面)
- 放置した場合: `definePlugin` などの引数の型を変えても固定のテストは通り、`apiVersion` を上げ忘れる。CLAUDE.md の「守る仕組みを置けない規約は、置けないと書く」に当たる

### 共有のモジュールに `vue-router` が無い。「同一性に頼るものをすべて入れる」の洗い出しが漏れている

- 根拠: 今の UI プラグインは `vue-router` を直接 import する (`client-web/src/ui/chat/TimelineView.vue:6` の `RouterLink`・`useRouter`、`TimelineScreen.vue:10`、`TagChip.vue:5`、`TimelineItem.vue:5`、`client-web/src/ui/define-ui.ts:23`)。vue-router は注入の鍵 (Symbol) の同一性に頼る。design の共有は `@nomie/plugin-api`・`@nomie/ui-api`・`vue` だけ (`design.md:89-92`、`design.md:81`)。ほかに今の UI が使う `@nomie/client-core/query-language.ts`、`@my/vue/composables/…` も入口に無い
- 確かさ: 確かめた
- 放置した場合: 今の UI プラグインと同じ書き方をすると、読み込みで失敗する (書き換えの検査が拾うので黙っては壊れない)。手本を書く段階 (tasks の 4.1) で入口を足すことになり、入口の名前の固定と `apiVersion` の判断がそこで揺れる。あわせて、プラグインの側の Vue の template のコンパイラの版と nomie の Vue の runtime の版を揃える仕組みも無い (推測。版がずれると、コンパイルした template が呼ぶ helper が runtime に無いことがある)

### CSP の守りの browser-check は `check` に入らず、手で走らせるときしか違反を落とさない

- 根拠: `client-web/scripts/browser-check.ts:4` 「`pnpm run check` には入らない。サンドボックスの外で走らせる」。nomie の `package.json` の `check` にも無い。`design.md:146` は守る仕組みを browser-check とだけ書く
- 確かさ: 確かめた
- 放置した場合: 後の change で inline の script や新しい接続先を足しても、browser-check を走らせるまで気づかない。そうと書かれていないので、守られていると読まれる

### サンプルのビルドの書き方で、読み込みの検査に落ちるか、CSS が黙って抜ける

- 根拠: `design.md:151` 「vite の library mode で `core.js` と `ui.js` を別々に作る」。UI プラグインは core のプラグインの定義を import する (`design.md:41`)。`design.md:70` 「module の中で `<style>` を足せる」
- 確かさ: 推測 (vite の library mode の振る舞いの知識による。ここでは試していない)
- 放置した場合: 1 回の build に 2 つの入口を渡すと、共通の定義が別の chunk になって相対の import が出て、読み込みで失敗する。SFC の `<style>` は library mode では別の CSS ファイルに出て module に入らないので、何もしないと画面の CSS が黙って抜ける

## ユーザーが判断すべきなのに、design に載っていない点

- ユーザーのプラグインの名前の空間 (ビルトインと分けるか、名前の規則を置くか)。operation に残り、同期で端末の外に出る
- つながないワークスペースを、登録の表に列を足して表すか、`local://` の文字列で表すか。列を足すと今の登録が読めなくなる (方針ではコストに数えない) ことと、文字列だと守る場所が散ることの得失
- 写しの更新を戻す手段 (前の版を残すか)。ユーザーがロールバックを心配していた点への答え
- 承認済みの案から変えた点 (型だけのパッケージ・試験用の口・File System Access と見張り・ui.css・CSP を web だけにすること・本番の `ws:`)
- 写しを読まずに起動する手段を置くか
- この change の後も、ユーザーがふだん使う Windows・Android (Tauri 版) ではユーザーのプラグインを使えないこと。proposal の Impact にはあるが、判断する点の一覧には無い

## 確かめられなかったこと

- vitest (4.1) の中で、data: の URL の `import()` と、その module からの data: の URL の import が、Node の素の `import()` と同じに動くか。Node 22 の素の実行では、data: の module から data: の再 export の module を import して大域の表の同じクラスを得られ、blob: の import は `ERR_UNSUPPORTED_ESM_URL_SCHEME` で失敗することを確かめた。vitest は dynamic import を自分の module runner に通すので、同じとは限らない
- tasks の 0.1 の試作が、client-web の本番のビルド (Rollup が名前空間のオブジェクトを作る形) で確かめるのか、dev サーバだけなのか。dev と build で名前空間の作られ方が違う
- Chromium で、ページの meta の CSP の下で blob: の module の `import()` が通ること (tasks の 0.1・0.2 に任せた)
- サンプルのリポジトリから nomie の test の helper を `link:` で使ったとき、nomie のソースが 1 つの実体に解決されること (tasks の 4.1 に任せた)
