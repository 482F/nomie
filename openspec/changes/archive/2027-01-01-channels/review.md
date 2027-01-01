# Review

## 結論

直してから進める。前の回の指摘 (戻せない形式の明示・版でなくテーブル定義・`can.update` の reject・変えるフォームのタグ・apiVersion・表示名) には応えている。
ただし「ユーザーが判断する点」の 4 (apiVersion を 3 に上げる) は、ユーザーが承認したときの説明 (「今の写しは作り直すまで読めない」) より影響が大きい: 写しを入れたワークスペースそのものが開かなくなり、今のコードでは作り直し (取り込み直し) も画面からできない。これを design に書き、戻る手順をタスクに入れてから進める。

## 指摘

### apiVersion を 3 に上げると、music・clock を入れたワークスペースが開かなくなり、今のコードでは画面から取り込み直せない

- 根拠:
  - `client-core/src/user-plugin/manifest.ts:106-109`: `apiVersion` が 3 でない manifest は `InvalidPluginError`。
  - `client-core/src/user-plugin/shelf.ts:215-245` の `list()`: manifest を読めない写しは console に出して一覧から外す。`client-core/src/user-plugin/host-load.ts` と `client-web/src/user-plugins/page-load.ts:83` はこの一覧だけを読むので、apiVersion 2 の写しは読み込まれない。
  - `client-core/src/terminal.ts:596-606` の `openRegistered`: 登録の行のプラグインの名前 (`f482.music` などを含む) に定義が無ければ `missingPlugins` でそのワークスペースを開かない (architecture.md の「足すだけで消さない」)。よって写しを入れたワークスペース (Windows の本番のインストールと moto g24 の「プラグインの確かめ」) は、アプリを更新した時点で開けない項目になる。
  - 取り込み直しの経路: `client-web/src/user-plugins/import.ts:171` が `shelf.readCurrentIfAny(name)` を呼び、`shelf.ts:166-192` の `readVersion` → `copyFilesOf` → `parseManifestData` が、置いてある apiVersion 2 の manifest で `InvalidPluginError` を投げる (catch は無い)。apiVersion 3 で作り直した写しを同じ名前で取り込もうとしても失敗する。
  - 消す経路: `client-web/src/shell/PluginsPanel.vue:66,210` は `shelf.list()` に出た写しだけを消せる。apiVersion 2 の写しは一覧に出ないので、画面から消すこともできない。
  - design の「ユーザーが判断する点」4 と tasks 1.3 は「作り直すまで読めない」「manifest を 3 にして作り直す」だけで、ワークスペースが開かなくなることにも、作り直しが今の取り込みで通らないことにも触れていない。
- 確かさ: 確かめた (コードを読んで。実行はしていない。1 から 2 に上げたとき (change `device-local-timer`) に同じことが起きたかは確かめていない)
- 放置した場合: ユーザーが Windows の本番のアプリを更新すると、music を入れたワークスペースが開かず、写しを作り直しても取り込めず、消すこともできない (保存先を手で消すしかない)。
  ユーザーは「写しを作り直せばよい」と読んで承認している。影響を書き直してユーザーに見せ直し、戻る手順 (前の apiVersion の写しを一覧に出して消せる・取り込み直しで前の版の manifest を読めなくても通す、など) を、写しのある端末を更新する前のタスクに入れる。

### チャンネルの設定が別の端末で変わると、打ちかけの本文が消える。読めない query では投稿欄が出ない

- 根拠:
  - `client-web/src/ui/chat/SearchedTimeline.vue`: `TimelineView` に `:key="props.query"` を付け、投稿欄は `TimelineView` の slot `footer` の中に描く。`ChannelScreen.vue` は `PostForm` をその slot に置く。query が変わると `TimelineView` ごと作り直され、slot の中の `PostForm` (本文・タグの並び) も作り直される。
  - 同じファイルは、query が読めなければ slot `footer` を描かない。
  - design の Decision 9「チャンネルの設定が画面を開いている間に変わったら、次に送った後から新しい初期値を使う (打ちかけの本文を消さない)」は、タグだけが変わる場合にしか成り立たない。spec の「チャンネルの投稿欄」は「query によらず投稿欄を出す」と書くが、Decision 4 のとおり受信したチャンネルは読めない query を持ちうり、そのときは出ない。
- 確かさ: 確かめた (コードを読んで。DOM のテストには、設定が変わる場面も読めない query の投稿欄の場面も無い: `test/src/client-web/ui/chat/channel.dom.spec.ts` のテスト名)
- 放置した場合: 別の端末で query を直した瞬間に、打っていた本文が黙って消える。spec と実装が食い違ったまま archive される。
  どちらに合わせるか (投稿欄を `TimelineView` の外に置く、または Decision 9 と spec を「query が変わると投稿欄も作り直す・読めなければ出さない」に直す) を決める。

### 「変えられるか」を `can.delete` で読むことを守る仕組みが無い

- 根拠: Decision 8 と `client-web/src/ui/chat/use-channel.ts` は、変えるフォームを出すかを `can.delete` で決める (`can.update` は受信した不正な設定で reject するため)。
  根拠は「`update` と `delete` の許可は同じ規則」だが、これを確かめるテストや型は無い (`client-core/src/plugin/builtin/channel/index.ts` の allow は、今は同じ `isOwner` を 2 か所から呼んでいるだけ)。
  backlog の「チャンネルと user の退会の change で決める」(後から変わる状態での拒否) や Non-Goals の「作った人以外が変える」は、まさに `update` と `delete` の規則を分けうる変更。
- 確かさ: 確かめた (仕組みが無いこと)。将来分かれるかは推測
- 放置した場合: `update` の allow だけを変えたとき、画面は古い規則でフォームを出し続け、型検査もテストも落ちない。
  「`update` と `delete` の allow が同じ結果を返す」ことを channel のテストで固定するか、design の守る仕組みに「無い」と書く。

### 投稿の後の一致の確かめが終わるまで、投稿欄が閉じたままになる (短い語の query で遅い)

- 根拠:
  - `client-web/src/ui/chat/use-channel-post.ts`: `send` は、`post` の後に確かめの検索を await してから resolve する。`use-post-form.ts` の `submit` は `send` が resolve するまで `sending` を真にし (本文は readonly)、本文を空にするのはその後。
  - `client-core/src/search.ts:296-311,476-478`: 全文索引で引けない `contains` (3 文字に満たない語) は、`and` の兄弟 (ここでは 1 件の `record`) で絞らずに、表の全体を区切って集める。architecture.md:1102「10 万件で 1 語 50〜60 ms」(PC の計測)。
  - 一覧の側も投稿の変化で検索を 3 回し直す (architecture.md の chat の残り) ので、確かめは 4 回目の全体の読みになる。
- 確かさ: 確かめた (待つ順と、区切って集める読み方)。moto g24 での時間は測っていない
- 放置した場合: 短い語を含む query のチャンネルでは、送るたびに、送った本文が残ったまま投稿欄が全体の読みの間だけ閉じる。遅い端末で目立つ。
  確かめを投稿の完了から切り離す (本文を空にしてから確かめる) のは design の範囲で済む。ユーザーの決まり (遅い端末で怪しい変更は moto g24 での計測を提案する) に当たるかも判断が要る。

### 変えるフォームを描く前に「作った人だけが変えられます」が出る

- 根拠: `client-web/src/ui/chat/use-channel.ts` の `canEdit` は `useAsyncComputed` の値が決まるまで `?? false` で偽。`ChannelSettingsScreen.vue` は `channel` を読めた後、`canEdit` が偽なら「このチャンネルは、作った人だけが変えられます」を描く。作った人が開いても、`can.delete` が返るまでこの文が出る。
- 確かさ: 確かめた (コードを読んで)。どれだけの間見えるかは推測
- 放置した場合: 作った人に一瞬「変えられない」と出る。テストは `.cannot-edit` が出るのを待つ形 (`channel.dom.spec.ts:265`) なので、作った人の側でもこの文が一度出ることを落とさない。読み込み中を別の状態にすれば直る。

### 画面が渡す ID で `post` を呼べるようになり、既にある ID を渡すと黙って何も作らない

- 根拠: `client-core/src/plugin/builtin/message/index.ts` の `post` の consumer は、同じ `messageId` の行があり、それがログの順で前なら何も書かずに applied にする。operation の関数 `post` は渡された ID が既にあるかを確かめない。続く `attach` は tag の allow が record を見ないので、その既にある件にタグを付ける。
  今まで operator からは必ず新しい ID だったので起きなかったが、apiVersion 3 で `@nomie/plugin-api` の `message` を使うユーザーのプラグインも ID を渡せる。file の `add` も同じ形 (先例はある)。
- 確かさ: 確かめた (consumer と allow)。実際に ID を使い回す呼び手は今は無い
- 放置した場合: ID を使い回す誤り (呼び手の不具合) は、「送れた」のに件が増えず、別の件 (他人のものでも) にタグが付くという形で、エラーにならずに出る。operation の関数で、手元に同じ ID の message があれば throw すれば、手元の誤りは表に出る (受信の扱いは変わらない)。

## ユーザーが判断すべきなのに、design に載っていない点

- apiVersion を上げたときの影響の全体 (写しを入れたワークスペースが開かない・今のコードでは取り込み直せない・消せない) と、写しのある端末 (Windows の本番・moto g24) をいつ更新するか。ユーザーが承認した説明はこれより軽い (1 つめの指摘)
- 一致の確かめの待ち時間を moto g24 で測るか (ユーザーの「怪しい変更は実機の計測を提案する」の決まりに当たるかもしれない)
- 画面の名前と引数 (`chat/channel?id=&at=`、`chat/channelSettings?id=&q=`、空の `id` が「作る」) はタブの保存と共有した URL に残る。architecture.md は URL の `q` を戻せないものとして扱っている。小さいが、戻せる判断の一覧にも載っていない

## 確かめられなかったこと

- apiVersion を 1 から 2 に上げたときに、写しのある端末で同じ詰まりが起きたか (そのときの手順の記録が見つからなかった)。Android の QuickJS の本体がユーザーのプラグインを同じ manifest の検査で読むか
- 投稿欄が `TimelineView` の作り直しで消えることを、実際の画面で確かめていない (Vue の slot の中の部品が slot を描く部品の子になることから推した)
- 確かめの検索の時間 (moto g24)
- テストと `check` は走らせていない (指示どおり読むだけ)。実装が途中なので、tasks のチェックが付いていないことと実装の進み具合の食い違いは見ていない
