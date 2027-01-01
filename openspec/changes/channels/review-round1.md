# Review

## 結論

直してから進める。design の中身 (後勝ち・許可・作り直し) は message の既存の形と揃っていて大きな誤りは無いが、
ユーザーが判断する点に、戻せない判断 (channel の operation の形式と名前) が載っておらず、item 2 の「版を上げて作り直す」は実際には戻しにくい手段を戻せると説明している。
ほかに、設定の画面で受信した不正なチャンネルを直せない穴と、変えるフォームで query がタグを黙って上書きしうる曖昧さがある。

## 指摘

### 戻せない判断 (channel の operation の形式と名前) が「ユーザーが判断する点」に無い

- 根拠:
  - design.md の「ユーザーが判断する点」は 1〜3 だけで、「ほかは戻せる判断 (下の Decision) で、暫定で決めた」と書く。
    Decision 1 の operation の body (`create { channelId, name, query, tags: { name, displayName }[], private }` など)、プラグインの名前 `channel`・type の名前・表 `channels` は、ログと全端末に残る。
  - 版を上げると、古い版の operation がログにあるワークスペースは開けない: `client-core/src/db-format.ts:469-489` (古い版か無くなった type の operation がログにあると止める)、
    architecture.md の「DB ごとの形式の記録」(「古い版の operation で止まるものは、upcaster の change (backlog [1]) まで古いコードのまま使うか、ワークスペースを捨てる」)。
    upcaster は未実装 (architecture.md:450)。止まるのはワークスペース全体 (message も含む)。
  - 後で変えたくなりうる点が body に焼き込まれる: タグを名前と表示名の写しで持つ (タグの表示名を変えても写しは古いまま)、`private` を真偽値で作成時に固定する
    (backlog の「後から変わる状態 (チャンネルの参加者、退会)」はメンバーの概念を後で入れうる)、query を文字列で持つ (query-language の意味の変化がそのまま効く)。
- 確かさ: 確かめた (開けなくなる仕組みはコードで確かめた。どの点を後で変えたくなるかは推測)
- 放置した場合: ユーザーは「戻せる」と読んで承認し、後で body の形を変えるときに、upcaster を先に作るか、チャンネルを作ったワークスペースを捨てることになる
  (ユーザーは Windows と moto g24 で実際のワークスペースを使っている)。
  後から足せるもの (type の追加) と、足せないもの (既存の type の body の形・名前) を分けて載せる。

### item 2 の「版を上げて作り直しを起こす」は戻せる手段でない

- 根拠: design.md の「ユーザーが判断する点」2「メンバーの誰でも変えられるようにするなら allow を変えるので、architecture.md の規則どおり版を上げて作り直しを起こす」。
  architecture.md:137 の規則は「版かテーブル定義も変えて」。上の指摘のとおり、版を上げると既存のワークスペースが開けなくなる。テーブル定義を変えれば開けたまま作り直しが走る (architecture.md:282「type の追加やテーブル定義の変更では開ける」)。
- 確かさ: 確かめた
- 放置した場合: 実装のときに版を上げると、channel の v1 の operation を持つワークスペースがすべて開けなくなる。手段を「テーブル定義を変える」と書けば、「戻せる」の説明が正しくなる。

### 受信した不正なチャンネルは、作った人でも設定の画面で直せない (can.update が reject する)

- 根拠:
  - Decision 4: operation の関数 `update` は、読めない query・規則に合わないタグで throw する。allow はこれを確かめないので、受信したチャンネルは読めない query や不正なタグを持ちうる (design が認めている)。
  - `can` は operation の関数を呼ぶ: `client-core/src/plugin-runtime.ts:408-435`。関数が throw すると `can` は false ではなく reject する (`WaitingError` だけが false)。
  - Decision 8 と channel-screen の spec「`can.update` が真なら変えるフォームを描く」は、`can.update` に何を渡すかを書いていない。今の設定をそのまま渡すと、不正なチャンネルでは reject になり、変えるフォームも消す口も出ない
    (`can.delete` は channelId だけなので通るが、消す口は変えるフォームの中にある: spec「変えるフォームは、`can.delete` が真なら…消す口を持ち」)。
- 確かさ: 確かめた (`can` の振る舞い)。画面が何を渡すかは未定なので、起きるかは実装しだい
- 放置した場合: 別の版の端末や不正な ally から来たチャンネルを、作った人が直すことも消すこともできない。画面は reject を理由として出すだけになる。
  `can.update` に渡す値を決める (許可の判定は channelId しか読まないので、検査を通る値を渡すか、判定だけの関数を使う) か、消す口を変えるフォームの外に出す。

### 変えるフォームで query を書き換えると、設定済みのタグが黙って置き換わりうる

- 根拠: Decision 9「タグの並びに手で触れるまでは、query を書き換えるとタグの初期値も追う」は、作るときに限っていない。
  channel-screen の spec の「チャンネルの設定」も、この文を「作るときの query の初期値は `q`、タグの初期値は…」の後に、作る・変えるを区別せずに書く。
  シナリオ「query を追うタグ」は作るフォームだけを試す。
- 確かさ: 確かめた (文書の曖昧さ)。どちらに実装されるかは推測
- 放置した場合: query が `#a`、タグが `a`・`b` のチャンネルを変えるフォームで query を `#a or #c` にすると、タグに触れていないので `a` だけになり、`b` が保存で消える。
  変えるフォームでは追わないと書くか、追うならシナリオで固定する。

### message の `post` の型の変化が、ユーザーのプラグインの API の規則 (apiVersion) に触れていない

- 根拠:
  - `client-core/src/plugin-api.ts:32` が `messagePluginDef` を `message` として `@nomie/plugin-api` に出している。同ファイルの冒頭と `test/src/client-core/user-plugin/api.spec.ts:4-8` は「名前を消すか型を変えたら apiVersion を上げる。型の変化はここでは落とせない」と書く。
    `operation.post` の引数が 2 つから 3 つ (必須) に変わるのは型の変化。design・tasks はこれに触れない。
  - 型検査に入らない呼び出しがある: `client-tauri/scripts/android-check/background-peer.ts:13` の `post(text, [])` (ルートの `tsconfig.json` の references は eslint-rules・client-core・client-web・test だけ)。
    引数が欠けたときに動くかは、実装が `messageId ?? uuidv7()` か `messageId === null ? …` かで変わる。
- 確かさ: 確かめた (規則と呼び出し)。ユーザーのプラグインの写し (f482.music・f482.clock) が `post` を呼ぶかは確かめられなかった (手元の nomie-plugins の枝には呼び出しが無い)
- 放置した場合: 規則を守らない前例になるか、実装の細部しだいで写しと確かめのスクリプトが実行時に失敗する。apiVersion を上げるかどうかを決めて design に書く。

### チャンネルの投稿欄のタグの初期値は、手元のタグの表示名で出すという既存の要件を満たさない

- 根拠: `openspec/specs/message-timeline/spec.md:207`「並んだタグは表示名 (手元に同じ名前のタグがあればその表示名) で出し」。
  今の手順は確定のときに `findTag` で引く (`client-web/src/ui/chat/use-post-form.ts:35-52`)。Decision 9 の初期値はチャンネルに保存した表示名の写しで、引き直すと書いていない。
  `attachTagByName` は手元にあるタグの表示名を変えない (`client-core/src/plugin/builtin/tag/attach-by-name.ts:24-27`) ので、投稿した後の timeline には手元の表示名が出て、投稿欄の表示と食い違う。
- 確かさ: 確かめた
- 放置した場合: タグの表示名を変えた後、チャンネルの投稿欄に古い表示名が出続ける。データは変わらない。

## ユーザーが判断すべきなのに、design に載っていない点

- channel の operation の形式と名前 (プラグイン・type・表の名前、body の形) が、upcaster の無い今は変えるとワークスペースを開けなくすること。特に、タグを名前と表示名の写しで持つこと、`private` を作成時に固定する真偽値にすること (上の 1 つめの指摘)
- `@nomie/plugin-api` の `message` の型が変わることで、ユーザーのプラグインの apiVersion を上げるか (上げると、今の写しは作り直すまで読めない)
- 並行の枝 `claude-duet/tag-completion` との順序。proposal の Impact は重なりを書くが、どちらを先に入れるか (この change はタグの入力を `use-tag-list.ts`・`TagListField.vue` に分ける) を決めていない

## 確かめられなかったこと

- 枝 `claude-duet/tag-completion` は手元に無く、タグの入力の分け方とどれだけぶつかるかは見ていない
- ユーザーのプラグインの写し (music・clock の枝) が message の `post` を呼ぶか
- Decision 7 の確かめの検索 (query の木と 1 件の `and`) の速さ。query に 3 文字に満たない語があると、実行器は 1 件に絞る前に本文を区切って全件読むかもしれない (search.ts の区切りの読み方から推測)。投稿のたびに 1 回なので実害は小さいと見るが、moto g24 では測っていない
- sqlite-wasm での名前の並べ方 (BINARY の比べ方で node:sqlite と同じはずだが、実行していない)
