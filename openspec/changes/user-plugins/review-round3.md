# Review

## 結論

直してから進める。spec の delta の 3 つが、既存の要件と矛盾したまま ADDED になっている。また、戻せない判断である名前の規則 (判断する点の 3) が、自分で挙げた例 `482f` と食い違っている。しかもその規則は、防ぐと言っている種類の衝突を防げていない。
あわせて、Decision 6 (`local://` の文字列で表す) と「前の版に戻す」が何を戻せるかは、ユーザーの判断が要る。

## 指摘

### spec の delta の 3 つが、既存の要件を MODIFIED にせず ADDED で足しており、archive 後の spec が矛盾する

- 根拠:
  - db-format: 既存の「形式の違う DB を開かない」は、止める条件を列挙しきっている。そのうえで「上の条件に当たらなければ、開かずに止めるのでなく作り直す」と書く (`openspec/specs/db-format/spec.md:80-95`)。delta は同じ版で body が違うときに止める条件を、別の ADDED の要件として足している (`specs/db-format/spec.md`)。既存の列挙と「当たらなければ作り直す」はそのまま残る
  - terminal: 既存の「開けなかった登録」は、理由を 4 種類 (形式の変化・ワークスペース DB が無い・端末固有の DB が無い・その他の失敗) に限る。さらにシナリオ「開けるプラグインから無くなった名前」→「その他の失敗」を持つ (`openspec/specs/terminal/spec.md:226-247`)。delta の ADDED「入っていないプラグインを使う登録」は、同じ状況の理由を「入っていないプラグイン」にする。2 つのシナリオが両立しない
  - workspace-handle: 既存の「接続の状態」は、状態を 5 つ (接続中・接続済み・失敗・切断・閉じた) と書き、「開いた直後は接続中」と書く (`openspec/specs/workspace-handle/spec.md:193`)。delta の ADDED は「開いた直後から閉じるまで『つながない』」という 6 つ目の状態を足すが、既存の文は変えていない
  - `openspec validate user-plugins --strict` は valid と出た (中身の矛盾は検査しない)
- 確かさ: 確かめた
- 放置した場合: archive すると、main の spec に矛盾する要件が並ぶ。シナリオに対して書くテストの片方 (既存の「その他の失敗」のテストなど) が落ちるか、どちらかを黙って書き換えることになる
- 直し方: 3 つとも、既存の要件の MODIFIED として書く

### 名前の規則 (戻せない判断) が、例と食い違ううえに、防ぐと言っている衝突を防げていない

- 根拠:
  - `design.md:15` は作者も名前も `[a-z][a-z0-9-]*` とし、例を `482f.bookmark` とする。`482f` は先頭が数字なので、この規則に合わない。spec の「テーブル名の規則」のシナリオ (`specs/user-plugin/spec.md:37`) も `482f.bookmark` を使う。そのためこのシナリオは、テーブル名でなく名前の規則で落ち、何も確かめずに通る
  - ビルトインのテーブルの SQL の名前は `tags`・`tag_aliases`・`tag_relations`・`messages`・`users`・`searchable_records`・`text_records`・`blob_refs` である (`client-core/src/plugin/builtin/*/format.json`、`createTableDef('tagAliases')` は tsutil の `camelToSnake` で `tag_aliases` になる)。どれも `<語>_` の形をしている
    - 作者が `tag`・`text`・`blob`・`searchable` なら、`<作者>_` の接頭辞がビルトインの名前の範囲と重なる
    - 後でビルトインに `foo_bar` を足すと、作者 `foo` と重なる。名前を分けて防ぐはずの「後でビルトインを足すと壊れる」が、テーブル名では起きる
    - 接頭辞どうしも互いを含む。作者 `a` の `a_b_x` は、作者 `a-b` の範囲 (`a_b_`) に入る
  - 規則が測るのが TableDef の名前か SQL の名前かが書かれていない
  - 規則を検査するのは manifest の `name` だけである (`design.md:139` の取り込みでの拒否、`specs/user-plugin/spec.md` の「名前の規則」)。ほかにも次の名前が operation・形式の記録・URL に残るが、規則の外にある。どれも、後で足すビルトインと重なれば同じ壊れ方をする
    - core.js に入れてよい「ほかの定義 (同じパッケージの依存先)」(`design.md:81`) の名前
    - ユーザーのプラグインが宣言した索引の提供者の名前 (形式の記録の持ち主 `index` になる。`db-format.ts:27-35`)
    - UI プラグインの名前 (URL の区間になる)
- 確かさ: 確かめた (規則の文、ビルトインのテーブル名、`camelToSnake` の実装、検査の範囲)
- 放置した場合: 作者を `482f` にしたまま実装すると、取り込みで断られるか、規則を実装に合わせて黙って緩めることになる (どちらも「実装の途中で止める」に当たる)。規則が operation と DB に残ってから接頭辞の欠陥に気づくと、ユーザーのプラグインの作り直しになる

### 使うワークスペースに選んだ写しがそのワークスペースで開けないと、ワークスペースが開けなくなり、写しを消す以外に戻せない

- 根拠:
  - 足した名前で開けなければ、その登録は「開けなかった」になり、行は変わらない (`terminal.ts:508-545` の `openRegistered`、terminal の delta)
  - 選んだ一覧は `current.json` に残り続け、毎回の用意で足そうとする
  - `admitUserPlugins` が照らし合わせるのは定義の名前だけである (`collectDefinitions` は同一性で比べる。`plugin-manager.ts:86-125`)。次のものは素通りし、DB を開くときに初めて失敗する
    - ビルトインとのテーブル名の重なり (上の指摘のとおり、接頭辞の規則では防げない)
    - 作るときに起きる失敗
  - 画面は「次の起動で足す」(まだ登録に足していない) の状態でも、外す操作を持たない (`specs/ui-shell/spec.md:5`、`design.md:133`)
- 確かさ: 確かめた (コードと spec の読み)。どの誤りで起きるかは推測
- 放置した場合: 写しの誤りで、それを選んだワークスペースが開けなくなる。戻すには写しを消すしかなく、その写しを使う他のワークスペースもまとめて「入っていないプラグイン」になる。Goals の「写しの誤りで、ほかのワークスペースが使えなくならない」に反する
- 直し方: 登録にまだ無い (足す前の) 選択は外せるようにすると、外す理由 (形式の照合) に当たらずに直る

### Decision 9 は、守るべき不変条件 (同じ版なら body のスキーマは同じ) を、開くときに、しかもログの中身に頼って確かめている

- 根拠:
  - 止めるのは「ログにその type の operation があるとき」だけである (`specs/db-format/spec.md`)
  - 端末 A が、ログにまだ operation の無いうちに、同じ版で body を変えた写しを取り込むことがある (オフラインの間に端末 B の古い body の operation がある場合など)。A は開けて、新しい body の operation を書く
  - body のスキーマは余分なキーも足りないキーも拒む (`tsutil/src/json/schema.spec.ts:185-193`)。同期すると、A では B の operation が、B では A の operation が broken になる。どちらかが写しを揃えると、今度は Decision 9 で止まる
  - 写しの置き場所は前の版を残すので (`design.md:18`、Decision 4)、取り込むときに前の版と形式を比べれば、operation を 1 件も書く前に、ログの中身によらず断れる
- 確かさ: スキーマが厳しいことと、止める条件がログに頼ることは確かめた。端末どうしで止まり続けるという帰結は推測
- 放置した場合: 同じ版での body の変更が、同期の後に両方の端末で broken として現れ、版を揃えても開けなくなりうる。端末ごとに違うビルドを同じ版で入れた場合は、取り込みでの比較でも残る。残ることを backlog に書いていない

### 「前の版に戻す」は、本物のワークスペースに書いた operation を戻さない。それなのに、ユーザーの「戻すのが面倒」への答えとして出している

- 根拠:
  - `design.md:18` は「前の版に戻す」を、ユーザーが心配していた本物のワークスペースでのロールバックへの答えとしている
  - operation のログに消す経路は無い (`client-core/src/operation-log.ts` に `operations` の DELETE が無い)。サーバにつながった本物のワークスペースでは、誤った版が書いた operation は他の端末に配られ、残り続ける
  - 版を下げて戻すと、新しい版の operation は止める理由にならずに broken になる (`openspec/specs/db-format/spec.md:88-89`)
- 確かさ: 確かめた
- 放置した場合: ユーザーは「戻せばデータも戻る」と受け取って承認しうる。実際に戻るのはコードだけで、誤った operation は同期した全端末に残る

### つながないワークスペースの「パスワードの列に空の文字列を書く」が、登録のパスワードの守り (印付きの型と lint) とぶつかる

- 根拠:
  - `registration-password.ts:9-21`: 列の型は `StoredPassword` (作れるのは `passwordColumns` だけ) で、鍵があれば暗号文だけを書くのが不変条件である
  - `passwordColumns` は、保管庫を使えない (`unavailable`) と投げる (`:160`)
  - `design.md:146` の「空の文字列を書く (読まない)」をそのまま書くには、型を通すキャストが要る (鍵があるときは平文を書くことにもなる)
  - `passwordColumns` を通すと、Tauri で保管庫を使えないときに、つながないワークスペースまで作れない。また用意の `readSettings` (`terminal.ts:372-405`) は、どの行のパスワードも読む
- 確かさ: 確かめた
- 放置した場合: 実装は、型検査を通すためのキャスト (止める条件) か、design に無い分岐に行き当たる

### 画面の側では、つながない項目を型で分けておらず、「文字列の判定は 1 か所」も成り立っていない

- 根拠:
  - 一覧の項目は `local: boolean` に加え、`serverUrl` に `local://<ID>` という URL に見える文字列を持つ (`design.md:148`)
  - client-web は `serverUrl` を 5 つのファイルの 22 か所で使う (`EntryItem.vue`・`WorkspaceHeader.vue`・`ConnectionForm.vue`・`WorkspaceForm.vue`・`WorkspacePage.vue`。`url.ts` を除いて grep)。どれも、`local` を見忘れても型検査は通る。たとえば `url.ts` の `serverSegment`・`canLink` は、`local://x` を区間 `x` の普通の項目として扱う
  - `local://` の判定は、design 自身の記述でも次の 3 か所にある (`design.md:144-147`)。`:144` の「1 か所に閉じる」と食い違う
    - terminal の変換
    - `open`・`changeConnection` の拒否
    - 画面の `serverUrlProblem`
- 確かさ: 確かめた (使う箇所の数)。見忘れが起きるかは推測
- 放置した場合: 画面の 1 か所が `local` を見忘れると、`local://` の値を URL として出すかリンクにする。それを型も lint も見つけない

### Tauri 版で、プラグインの画面と写しの置き場所をどうするかが決まっていない

- 根拠:
  - Tauri 版も client-web の `dist` を読む (`client-tauri/src-tauri/tauri.conf.json:7`)
  - nomie の窓と本体の窓は incognito で開く (`client-tauri/src-tauri/src/data_folder.rs:198-221`)
  - design と spec は「Tauri ではこの change の後も使えない」と書く。一方で、Tauri のビルドでプラグインの画面を出さない、または写しの置き場所を持たない、という要件が無い (web-host の delta は OPFS に置く、とだけ書く)
- 確かさ: 要件が無いことは確かめた。incognito の webview で OPFS がどう振る舞うかは推測 (PC は窓ごとに保存場所が分かれ、本体が写しを見ない。Android は起動の間だけ残る)
- 放置した場合: ふだん使う Android でユーザーが取り込むと、起動し直したときに写しが消える。そのプラグインを足したワークスペースは「入っていないプラグイン」で開けなくなる

### spec は、ページの共有のモジュールから `vue-router` を落としている

- 根拠: `design.md:106` は、ページの共有のモジュールを `vue`・`vue-router` とする。`specs/user-plugin/spec.md:42` は、ページを `@nomie/plugin-api`・`@nomie/ui-api`・`vue` とし、`vue-router` が無い
- 確かさ: 確かめた
- 放置した場合: spec のとおりに実装すると、`vue-router` を import する UI プラグイン (`useRoute`・`RouterLink`) は読み込みで失敗する

### 本体が照らし合わせた写しの失敗を、ページへどう渡すかが設計されていない

- 根拠:
  - user-plugin の delta は「失敗した写しと理由を画面に知らせる」を要件にする。`design.md:128` は「写しの一覧の状態として画面に出す」とだけ書く
  - 本体とページの境 (`terminal-channel/`) は Impact に無い。tasks の 2.4 も、つながないワークスペースの口と一覧の項目だけを通す
- 確かさ: 確かめた
- 放置した場合: 実装のときに、design に無い境のメッセージ (形式) を決めることになる

### Tauri の dev は web 版と同じ dev サーバの番号を使うので、web の dev サーバが動いていると CSP が Tauri の webview に付きうる

- 根拠:
  - `tauri.conf.json:8-9` の devUrl は `http://localhost:35942` で、`beforeDevCommand` は client-web の `dev` である
  - `vite.config.ts` は 35942 を `strictPort` で使う (web 版の OPFS の origin を固定するため)
  - CSP を付けないのは、`TAURI_ENV_PLATFORM` を受けて起動した dev サーバだけである
- 確かさ: 推測 (dev サーバが既に動いているときの Tauri の CLI の振る舞いは確かめていない)
- 放置した場合: Tauri の dev の窓が CSP 付きのページを読み、Tauri の IPC (`connect-src` に無い) が止まる

### architecture.md の「テーブル名に接頭辞を付けない (案 P1)」を変えるのに、design がそれを判断として書いていない

- 根拠:
  - `document/architecture.md:777-779` は、「他人のプラグインを入れる想定が出たら考え直す」とする
  - design の判断する点の 3 は、ユーザーのプラグインにだけ接頭辞を課す (案 P2 の一部)。それなのに P1 との関係に触れない
  - tasks の 5.2 は「プラグインの節を直す」とだけ書く
- 確かさ: 確かめた
- 放置した場合: architecture の確定した判断と実装が、黙って食い違う

### ユーザーのプラグインどうしの依存ができないことが書かれていない

- 根拠: `collectDefinitions` は同じ名前の定義を同一性で比べる (`plugin-manager.ts:94`)。写し B が写し A の定義を自分の core.js に入れると、A の写しの定義とは別のオブジェクトになり、照らし合わせで B が失敗する
- 確かさ: 確かめた
- 放置した場合: 2 つ目のプラグインを書くときに初めて気づく。manifest の形 (依存を宣言する欄が無い) は戻せない判断に入っている

## ユーザーが判断すべきなのに、design に載っていない点

- **つながない登録を `local://` の文字列で表すこと (Decision 6)**。端末固有の DB の形式を変えないために、型でなく文字列で見分ける案を採っている。理由は、表を変えると Windows・Android の今の登録がすべて読めなくなること。これは作業ディレクトリの方針 (互換性より、種類ごと防ぐ案を既定にする) の逆を採る判断で、保存したデータ (端末固有の DB) にも残る。「戻せる判断」の一覧にだけ載っている
- **「前の版に戻す」で戻るのはコードだけで、本物のワークスペースに書いた operation は戻らず、同期した全端末に残ること**。ユーザーの「本物で試して間違えたら戻すのが面倒」への答えになっていない
- **名前の規則で、作者に数字始まり (`482f`) を許すか**。許すとテーブル名の接頭辞も数字始まりになる。あわせて、規則を、依存先の定義・索引の提供者・UI プラグインの名前にも広げるか
- **写しを端末から消すと、それを足したワークスペースはその端末で開けなくなること**。判断する点の 6 から導けるが、写しを消す操作の帰結としては書かれていない

## 確かめられなかったこと

- tasks の 0.1 (Chromium の Worker とページで、blob: の module を import し、大域の表を介して共有すること)。試作を走らせていない
- tasks の 0.2 (CSP の下で、今の browser-check がすべて通ること)
- vitest の中で data: の URL の module が data: の URL の module を import し、大域の表の同じオブジェクトを得られること。設定の無い vitest (v4.1.12) では通った。nomie の `test/vitest.config.ts` の下では走らせていない
- 既に dev サーバが 35942 で動いているときに、Tauri の CLI が `beforeDevCommand` をどう扱うか
- Tauri の incognito の webview で、OPFS が窓ごとにどう分かれ、どこまで残るか
- `raw.githubusercontent.com` が `access-control-allow-origin: *` を返すことは curl で確かめた。dev サーバの COEP (`require-corp`) の下で、ページからの fetch が通るかは走らせていない
