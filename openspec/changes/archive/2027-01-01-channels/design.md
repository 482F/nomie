# Design

## ユーザーが判断する点

1. **プライベートなチャンネルに投稿した message を、ほかの人の画面から隠すか**: 隠さない (2027-01-01 にユーザーが決めた)。
   プライベートなのはチャンネルの一覧の項目だけ。後から隠すなら、message に読めるユーザを持たせ、`post` の版を上げて upcaster で古い版を「全員に見える」にする別の change にする
   (それまでにプライベートなチャンネルで投稿した message は全員に見えるまま残る)
2. **channel の operation の形式と名前** (戻せない。upcaster が無い今は、版を上げるか type を消すと、古い operation を持つワークスペースが message ごと開けない。`db-format.ts` の照合):
   プラグイン `channel`・type `create`/`update`/`delete`・表 `channels`、body は Decision 1 のとおり。後で変えたくなりうる点:
   - タグを `{ name, displayName }` で持つ。表示名は、手元に無いタグを投稿で作るときの最初の表示名にだけ使い、画面は手元のタグの表示名で出す (Decision 9)
   - `private` は作るときの真偽値で、変えない。メンバーや公開範囲の切り替えは、後から type を足して表せる (既存の type は変えない)
   - query は検索の文字列で持つ (URL の `q` と同じ。architecture.md の「検索の文字列」: 一度通した書き方の意味は変えない)

   後から足せるのは type とテーブル定義の変更 (開けたまま作り直す)。既存の type の body と名前は変えられない。
   この枝はまだどの端末にも入っていないので、ユーザーが使い始める前なら直せる
3. **パブリックなチャンネルを変えられる人**: 作った人だけ。誰でも変えられるようにするなら allow を変えるので、architecture.md の規則どおりテーブル定義も変えて作り直しを起こす (版は上げない。開けたまま作り直せる)
4. **ユーザーのプラグインの API の apiVersion**: 3 に上げる (2027-01-01 にユーザーが決めた)。message の `post` の operation の関数に引数が増えて型が変わる (Decision 6) ので、
   決まり (`client-core/src/plugin-api.ts`) どおり上げる。今の写し (music・clock) は作り直すまで読めないので、nomie-plugins の写しの `apiVersion` も 3 にして作り直す。
   作り直して取り込むまでは、その写しを登録に含むワークスペースは開かない (`missingPlugins`)。古い写しはプラグインの一覧に出ず、外せない。
   点検 (review-round2) で、取り込み直しも、前の版の manifest を読めずに断ることが分かった (`import.ts` が前の版を読んで比べる)。
   今の規則で読めない前の版は比べずに置き換えるように直す (Decision 10)。端末に入れ直すのは、ユーザーに聞いてから

ほかは戻せる判断 (下の Decision) で、暫定で決めた。

## いちばん自信の無い点

チャンネルの設定を、名前・query・タグをまとめた 1 つの後勝ちにしたこと (Decision 2)。
2 つの端末で別々の項目を同時に変えると、片方の変更が丸ごと消える。項目ごとの後勝ちにすると、片方の query と、もう片方の (その query に合わせた) タグが組み合わさり、投稿した件がどちらの意図の一覧にも出ない組になりうる。
使う人は作者 1 人で、同時に同じチャンネルの設定を変える場面は少ないと見ている。考え直す条件: 設定の変更が消えたことに気づいたとき (項目ごとの type を足す。既存の `update` は残せる)。

## Decision 1: チャンネルの表と operation

表 `channels` (1 行 1 チャンネル):

| 列 | 中身 |
| --- | --- |
| `id` | チャンネルの ID (UUIDv7) |
| `owner` | 作った人 (ログの順で最初の `create` の operation の user。null もある) |
| `private` | プライベートか (`create` で決め、変えない) |
| `createdAt` | 最初の `create` の作成時刻 |
| `createId`・`createLamport` | 最初の `create` の operation の id と lamport |
| `name`・`query`・`tags` | 今の設定。`tags` は `{ name, displayName }` の配列の JSON の文字列 |
| `settingsId`・`settingsLamport` | 今の設定を書いた operation (`create` か `update`) の id と lamport |
| `deleted` | 削除済みか (取り消しは無い) |

operation (どれも版 1):

- `create { channelId, name, query, tags: { name, displayName }[], private }`
- `update { channelId, name, query, tags }`
- `delete { channelId }`

`tags` を別の表にしないのは、読むのも書くのも設定の全体としてだけで、タグで引かないから。値は body のスキーマの検査を通った operation からだけ書くので、JSON の形は consume が保証する。

同じ `channelId` の `create` が重なれば、ログの順 (`lamport`, `id`) で前のものを残す。前のものが後から届いたら `RebuildRequiredError` で作り直す
(作った人が変わり、評価済みの `update` と `delete` の許可が変わりうる。message の `post` と同じ形。architecture.md の「許可と表示の判定を分ける」)。

## Decision 2: 設定はまとめて後勝ち

`update` は名前・query・タグをまとめて置き換え、今の設定を書いた operation より後 (`lamport`, `id`) のときだけ効く。`create` も設定を書く 1 つとして比べる。
理由は「いちばん自信の無い点」。削除済みのチャンネルへの `update` も設定を書く (見えないので違いは出ない。判定を省かない)。

## Decision 3: 許可

- `create`: 誰でもできる (ログインしていなくてもよい。画面はログインしている間だけ作る口を出す)
- `update`・`delete`: operation の user がチャンネルの作った人と等しいときだけ。チャンネルが無ければ `WaitingError` (受信したものは `create` を待つ)

作った人はログの順で最初の `create` のもので変わらないので、判定は届く順によらない。
パブリックなチャンネルも作った人だけにする (「ユーザーが判断する点」の 2)。
backlog の「許可 (allow) の規則」の残り (後から変わる状態 (チャンネルの参加者、退会) で拒否する形) は、この change にはメンバーの概念が無いので関わらない。

## Decision 4: 値の検査は operation の関数で

operation の関数 (`create`・`update`) は、名前が空白だけでないこと、query が読めること (`parseQuery`)、タグの名前と表示名が規則に合うこと (`tagIdOf`・`assertValidTagDisplayName`) を確かめ、合わなければ throw する。
タグは名前の重なりを除く (前のものを残す)。allow はこれらを確かめない (query の書き方と名前の規則は版で変わりうり、端末で判定が分かれると収束しない。tag の allow と同じ考え)。
そのため受信したチャンネルは、読めない query や規則に合わないタグを持ちうる。画面は、読めない query を timeline と同じく理由を出して描かず、規則に合わないタグは投稿欄の初期値に入れない。

## Decision 5: 見えるチャンネルを core で絞る

core は、見る人 (`viewer`。画面のログイン中のユーザ) を引数に取る:

- `getChannels(viewer)`: 削除されておらず、パブリックか、作った人が `viewer` のチャンネル。名前、ID の順
- `getChannel(channelId, viewer)`: 同じ条件で 1 つ。見えなければ null

絞り込みの規則を core の 1 か所に置く (一覧と 1 つの画面で規則が分かれない)。consume はログイン中のユーザに左右されない (architecture.md)。
並べ方は名前の順 (SQLite の既定の比べ方) で暫定。並べ替えの口は作らない。

## Decision 6: 投稿した件の ID を画面が持つ

message の `post` の operation の関数を `post(text, tags, messageId | null)` にする。null なら今までどおり UUIDv7 で作る (file の `add` と同じ形)。
公開面の operator は値を返さないので、投稿した件を画面が知るには、ID を先に作って渡すしかない。
body は変えないので形式も変わらない。手元に同じ ID の message があれば operation の関数が throw する (件が増えずに、既にある件にタグだけが付くのを防ぐ)。チャンネルの `create` も同じく `create(name, query, tags, private, channelId | null)` にする (作った後にそのチャンネルの画面へ移るため)。

型検査に入らない呼び出し `client-tauri/scripts/android-check/background-peer.ts` も直す。

比べた案: operator が operation の結果を返す形は、公開面と境の型を全プラグインで変える。ID を返す core の関数 (「最後に投稿した件」) は、別の端末の同じユーザの投稿と見分けられない。

## Decision 7: 投稿した件が query に一致するかを確かめる

チャンネルの画面の投稿欄は、投稿が済んだら、チャンネルの query の木と `recordTree('messages', messageId)` の `and` を 1 件だけ検索する。
一致しなければ、投稿欄に「投稿した件はこのチャンネルの検索に一致しないので、ここには出ません」と、その件へのリンクを出す。次に送り始めるまで出しておく。
確かめは送る手順の外で行い、待たない (3 文字に満たない語の query では全件を読むので、投稿欄を止めない。moto g24 では測っていない)。送り始めるたびに世代を進め、前の投稿の確かめの結果は捨てる。
query が読めないチャンネルでも投稿欄は出し、送った件は一覧に出ないので知らせる。
一覧と同じ検索の木を使うので、まだ使えない条件や読み込んでいないプラグインの条件で一覧に出ないときも知らせる (一覧に出ないことが知らせたいこと)。
投稿から確かめるまでの間に同期で件が変わることはありうるが、知らせが外れるだけで、データは変わらない。

## Decision 8: 画面と URL

chat の UI プラグインに画面を足す (宣言に channel の core のプラグインを足す):

- `channels` (引数なし): 見えるチャンネルの一覧 (名前、プライベートなら「自分だけ」) と、新しく作るリンク
- `channel` (`id`・`at`): チャンネルの名前・一覧と設定へのリンク、query の timeline、投稿欄。見えないチャンネルは「このチャンネルはありません」
- `channelSettings` (`id`・`q`): `id` が空なら作る (`q` は query の初期値)、あれば変える。消すのもここ (確かめてから)

timeline の部品 (`TimelineView`) は、`at` を書く先 (行き先を作る関数) を外から受け取り、`showLatest` を expose する。
投稿欄は画面が一覧の外に置く (一覧は query ごとに作り直すので、中に置くと、別の端末で設定が変わったときに打ちかけの本文が消える)。
timeline の画面は今までどおり message の一覧でだけ投稿欄を出し、チャンネルの画面はいつも出す (一致しなければ Decision 7 で知らせる)。
timeline の画面には「この検索でチャンネルを作る」リンクを足し、外枠の画面のリンクに「チャンネル」を足す。

作る・変える・消すの口は、ログインしている間だけ出す。変える・消すの口は、作った人かどうかを `can.delete(channelId)` で読んで、真のときだけ出す
(`update` と `delete` の許可は同じ規則。`can.update` は operation の関数の値の検査も走らせ、受信した不正な設定 (読めない query など) では false でなく reject するので、直したいチャンネルでフォームを出せなくなる。許可の規則を画面に書き直さない)。
変えるフォームは今の設定をそのまま初期値にし、保存で operation の関数が値を検査する (不正なら理由を出して保存しない)。
プライベートかどうかは作るときだけ選べる。

## Decision 9: 投稿欄のタグの初期値

投稿欄は、タグの並びの初期値を受け取る (チャンネルの画面ではチャンネルのタグ。規則に合わないものは除く。timeline の画面では空)。
並べるときは確定と同じく、手元に同じ名前のタグがあればその表示名にする (message-timeline の「投稿欄のタグ」。チャンネルに保存した表示名は、手元に無いタグの最初の表示名にだけ使う)。
送れたら、本文を空にし、タグの並びを初期値に戻す。チャンネルの設定が画面を開いている間に変わったら、次に送った後から新しい初期値を使う (打ちかけの本文を消さない)。

設定の画面のタグは、投稿欄と同じ入力 (1 つずつ確定する) を使う。入力の手順 (`use-tag-list.ts`) と部品 (`TagListField.vue`) を投稿欄から分けて、両方が使う。
タグの初期値は query の最初のタグ (`#名前`。`and`・`or` の子を前から順に見て最初の葉。手元に同じ名前のタグがあればその表示名)。
作るフォームでだけ、タグの並びに手で触れるまでは、query を書き換えるとタグの初期値も追う。触れた後は追わない。
変えるフォームは追わない (保存済みのタグを黙って置き換えない)。

並行の枝 `claude-duet/tag-completion` は投稿欄のタグの入力を候補つきの入力にする。後から入れる方が、候補つきの入力を `TagListField.vue` に置く形で直す (どちらが先でも、置き場所が 1 つになる)。

## Decision 10: 読めない前の版の写しを置き換える

写しを取り込むとき、入れてある前の版を今の規則で読めなければ (`InvalidPluginError`)、前の版と比べずに置き換える (`client-web/src/user-plugins/import.ts` の `readPreviousCopy`)。
入れたときは読めた manifest が読めないのは規則が変わったとき (`apiVersion` を上げた) で、作り直した写しで置き換えるのが直し方だから。
比べないので、前の版と同じ版で body のスキーマを変えた写しも入る。そのときは形式の記録の照合 (`db-format.ts`) が作り直しか「形式の変化」で表に出す。
破れていた不変条件: 「apiVersion を上げたら、写しを作り直して取り込み直せば使える」(`manifest.ts` の注と device-local-timer の design が前提にしていた)。
同じ種類の箇所: プラグインの一覧 (`shelf.list`) も読めない写しを出さないので、画面から外せない。置き換えられるので、この change では直さない。

## Non-Goals

- プライベートなチャンネルの投稿を隠すこと (「ユーザーが判断する点」の 1)
- チャンネルの並べ替え・フォルダ・未読の数
- チャンネルを横断検索にすること、ワークスペースをまたぐチャンネル
- 作った人以外が変える、パブリックとプライベートを後から切り替える (type を足せば後からできる)

## 守る仕組み

- apiVersion: `client-core/src/user-plugin/manifest.ts` の `pluginApiVersion` を 3 にし、写しの manifest も 3 にする
- 作った人だけが変えられること・重なった `create`・後勝ち: `test/src/client-core/plugin/builtin/channel.spec.ts` と収束のテスト (fixture と commands。偽造した `update`・`delete`・`create` を含む)
- 形式: `channel/format.json` と `convergence.json` (形式の固定)
- 見えるチャンネルの規則: core の 1 か所と、そのテスト
- `update` と `delete` の許可が同じ規則であること (画面が `can.delete` で読む前提): channel のテスト「ほかの人の変更」が両方の `can` を比べる
- 読めない前の版の写しの置き換え: `test/src/client-web/user-plugins/import.spec.ts`
- 一致しない知らせ・タグの初期値・画面: client-web のテスト (`*.dom.spec.ts` と composable のテスト)
