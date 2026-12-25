# Design

## ユーザーが判断する点

形式 (プラグインの名前・operation の body・その検査) は、ログと各端末に残るので戻せない。

1. **プラグインの名前は `file`、type は `add`・`attach`・`detach`・`remove`** (戻せない。2026-12-25 にユーザーが了承)
   - `add`: ファイルの ID (UUID)・名前・大きさ (バイト)・元のファイルの更新日時・元のファイルの作成日時 (取れなければ null)・中身 (blob の番号)・**付ける record の ID (無ければ null)**
     - 足すことと付けることを 1 つの operation にする (1 つのトランザクションで記録する)。別々の operator にすると、間で落ちたときにどこにも付いていないファイルが残り、keepAll の既定ではその中身をすべての端末が取り続ける。
       今の definer では、1 つの operator が自分の別の type を続けて出す口が無い (続けられるのはほかのプラグインの operation だけ)
     - 付けた組は、その `add` の (lamport, id) で後勝ちの比較に入る (後の `detach` で外れる)
   - `attach` / `detach`: (ファイル, record) の組の付け外し。組ごとに後勝ち (tag の付け外しと同じ)。1 つのファイルを後から別の record に付けるのにも使う
   - `remove`: ファイルを消す (下の 3・4)
   - 名前の変更と中身の差し替えは入れない (要るときに type を足す。type を足すだけなら版は上がらない)
2. **file が持つのは、中身のバイト列から取れない情報だけ。プレビューや画像の情報は持たない** (戻せない。2026-12-25 のユーザーの指示: 「file では画像サムネイルの仕組みは持ちません。image か media プラグインを作って、そこでサムネイルや exif の管理を行う」「本体のバイナリから取れない情報はテーブルで持っておいて、元のファイルと同一のものが復元できるようにしたい」)
   - 名前と元の更新日時は、中身のバイト列に入っていない (ファイルシステムや画面が持つ情報)。だから `add` の body に入れ、表に持つ
     - 一部の形式は中身に日時を持つ (写真の EXIF の撮影日時、PDF の作成日時など)。それは形式ごとの情報なので、image や media のプラグインの側で読む
   - 大きさは中身から取れるが、中身を取る前に出したいので持つ
   - 登録日時は `add` の operation の作成時刻 (id から導かれる。ほかの operation と同じ)。表に `addedAt` として写す。更新日時 (登録後に変わる時刻) は、名前の変更などの type が無いので今は持たない
   - 元の更新日時は、ブラウザの File の `lastModified` (ミリ秒)。ブラウザは、分からないときにも今の時刻を入れるので、いつも値がある (null にしない)。
   - 元の作成日時は、取れるときだけ持つ (2026-12-25 のユーザーの指示「作成日時だけは元の値が取れるならそれを保持してほしい」)。ブラウザの File に無いので、ブラウザ版では null。
     Tauri 版のファイルの選択などで取れる入り口を作ったら入れる (その入り口は画面の change。Linux のファイルシステムには作成日時が無いことがある)。ログの形は戻せないので、列は今足しておく
   - **「元と同じ」にする範囲は、名前・更新日時・作成日時 (取れたとき)・バイト列** (2026-12-25 にユーザーが了承)
     - 種類 (MIME) は持たない。ブラウザの File の `type` は、ファイルシステムが持つ情報ではなく、ブラウザが拡張子から決めた値なので、名前から導ける (2026-12-25 のユーザーの指摘「種類は名前に包含される」)。要るところ (画面) が拡張子から決める
     - 持たないもの: フォルダの中の位置 (フォルダを選んだときの `webkitRelativePath`)、権限や属性 (読み取り専用・実行可など)。添付は 1 つずつのファイルとして扱うので、どれも今の入り口では取れないか使わない
     - ユーザーは、作成日時のほかは要らないと決めた (2026-12-25)
   - 復元: 中身のバイト列 (番号は中身の manifest のハッシュなので、取り寄せたものは元と同じ) と、表の名前・更新日時で、元と同じ File を作れる (File は作成日時を持たないので、作成日時は保存の口が付ける)。
     ブラウザのダウンロードは日時を付けられないので、保存したファイルの日時は保存した時刻になる。Tauri 版で付けられるかは確かめていない (client-tauri にファイルの口がまだ無く、Android の保存先で付けられるかも分からない)。保存の口は画面の change で作る
   - 名前には、検査を置かない (どんな文字列も受け入れる。後から規則を足すと、端末の間で表が食い違うので足せない)。
     保存の口では、名前に `/` や `..` などがあっても保存先の外に出ないように直す (画面の change への引き継ぎ)
   - 比べた案 (見送り): 画像の荒いサムネイルを body に入れる (architecture.md の今の書き方)。image や media のプラグインに移す。その形は、そのプラグインを作るときに決める
3. **消せるのは、ファイルを足した人だけ** (2026-12-25 にユーザーが了承)
   - `remove` は、中身を全端末から物理的に消す (7 日後) ので、作り直しでも後から届く operation でも戻らない、ただ 1 つの操作になる。message の `edit` と `delete` が投稿者だけなのと同じく、足した人 (`add` の user) だけに許す
   - 付け外しは誰でもできる (付け直せば戻る)
   - 限界: `lamport` は送り手が付けるので、小さい `lamport` の `add` を同じ ID で送る不正な端末は、他人のファイルの足した人になり、中身を全端末から消せる (message の投稿者と同じ限界。参加している端末は信頼する前提)
4. **「消す」で残るもの** (戻せない。2026-12-25 にユーザーが了承): 中身だけを消し、`add` の operation (名前・大きさ・日時) はログに残る
   - 理由: ログは追記だけで、operation を消す口が無い (同期と作り直しがログに頼る)。中身は blob の規則で、使う record が無くなって 7 日後に各端末から消える
   - 同じ中身を別のファイルとしても足していれば、片方を消しても中身は残る (番号は中身から決まり、使う record が 1 つでもあれば消えない)
5. **message を消したときの添付は消さない** (戻せる。2026-12-25 にユーザーが了承)
   - message の `delete` で、付いていたファイルは消えない (組は残り、画面は消えた message の添付を出さない)。ほかの record に付け直せる
   - 消したいときは、画面が message の `delete` と一緒にファイルの `remove` を呼ぶ (次の change で決める)
6. **手元に置く既定は keepAll の既定** (戻せる)。従量制でない回線のときに、すべての端末がすべての中身を取る
   - 取り方は、端末ごとの設定で変えられる (keepAll に実装済み: 従量制でないとき (既定)・いつでも・求めたものだけ。ファイルごとの「取る」「取らない」もある)。設定の画面は次の change

戻せる判断 (勧める案で書いてある):

- ファイルの ID は足す端末が作る UUID (Decision 1)
- 未着の検査は consumer に置く (allow に置くと、`can` が足す前のファイルを見て常に偽になる。tag と同じ) (Decision 1)
- 付け外しは消した後も後勝ちのまま適用し、読む口が消した印で絞る (届く順によらずテーブルが同じになる) (Decision 1)
- core の読む口: ID で 1 件、record に付いたファイルの一覧 (record の ID をまとめて受け取り、組の配列で返す) (Decision 3)
- 名前の検索 (本文の索引 `text`) は、画面を作る change で入れる (今入れると、語の検索に、まだ描けないファイルの件が混ざる) (Decision 3)
- 付け外しの対象の record の存在は検査しない (tag と同じ) (Decision 2)
- Android の webview で File の `lastModified` に何が入るかは確かめていない (今の時刻になるかもしれない)

## Context

- 中身を入れる口は、ワークスペースの中身の口の `import(file)` (番号を返す。`blob/workspace-blobs.ts`)。番号は body の `lazy` の項目に入れ、consumer が索引の提供者 `blobRefs` に `set(recordId, refs)` で登録する
- test の helper (`test/src/helper/blob-plugin.ts`) に、すべて置くテスト用のプラグイン (`testFile`) がある。これを本物の file プラグインの形の参考にし、test の中だけに残す
- tag の付け外しは、(タグ, record) の組ごとに後勝ちで、外した組も行を残す (`plugin/builtin/tag/`)。record の ID はただの文字列で、存在を検査しない
- message の `post` の body は `messageId` と `text` だけ (`plugin/builtin/message/index.ts`)。添付を body に足すと版が上がる
- ビルトインに足すと、`ensure-plugins` で今の登録にも足され、ほかの端末の file の operation を取り寄せる

## Goals / Non-Goals

Goals:

- ファイルを足して、任意の record に付け外しでき、ほかの端末に届き、中身を手元に置く
- 消したファイルの中身が、各端末から消える
- 中身のバイト列と表の値から、元と同じ名前・更新日時・中身の File を作れる

Non-Goals:

- 画面 (添付の選択と D&D、timeline と note での表示、取り方の設定、進み具合)。次の change
- 名前の変更、中身の差し替え、プレビューやサムネイル (image や media のプラグイン)、中身の全文索引
- 保存の口 (ダウンロード、Tauri のファイルの保存と日時)
- ログから `add` の operation を消すこと

## Decisions

### 1. テーブルと type (戻せない。ユーザーが判断する点の 1・2・3)

- `files`: `id` (主キー)・`name`・`size`・`lastModified`・`created`・`blob` (この 5 つは null 可。`remove` で空にするため。`add` では `created` のほかは null にならない)・`addedBy` (`add` の user)・`addedAt` (`add` の作成時刻)・`removed` (boolean)・`operationId`・`lamport` (どの `add` の値かの比較用)
  - 同じ ID の `add` が重なったら (起きないはず)、(lamport, id) の前の `add` を残す。後の `add` は何も書かずに (組も付けずに) applied にする。
    前の `add` が後から届いたら、consumer は `RebuildRequiredError` を投げ、file をログから作り直す (architecture.md の「allow が読む事実を、ログの順で前の operation が書き換えるなら作り直す」。message の `post` と同じ)。
    `remove` の allow が読む `addedBy` も、作り直しでログの順に評価し直されるので、届く順によらない
  - `remove` は `removed` を立て、中身の列 (`name`・`size`・`lastModified`・`created`・`blob`) を空 (null) にし、`blobRefs` を空にする。残すのは `id`・`addedBy`・`addedAt`・`removed`・比較の列だけ
- `fileRecords`: (`fileId`, `recordId`) を主キーにし、`attached` (boolean)・後勝ちの比較の列 (tag の `tagRecords` と同じ) を持つ。外した組も行を残す
  - `add` の付ける record の ID が null でなければ、その `add` で組を付ける (比較はその `add` の (lamport, id))
  - 付け外しは、ファイルが消した後でも、後勝ちのまま適用する。読む口が `removed` で絞る (消した後に届いた `attach` を「何もしない」にすると、ログの順の replay と届いた順でテーブルが食い違う)
- body:
  - `add`: `{ fileId: ref(files.id), name: string, size: integer, lastModified: integer, created: nullable(integer), blob: lazy, recordId: nullable(string) }`
  - `attach` / `detach`: `{ fileId: ref(files.id), recordId: string }`
  - `remove`: `{ fileId: ref(files.id) }`
- `blobRefs` に登録する種類 (中身の口の絞り込み (`image/*` など) に使う) は、consumer が名前の拡張子から決める (`file/media-type.ts`。分からなければ `application/octet-stream`)。
  派生の索引なので、対応表を変えても形式は変わらない (古い版の端末とは絞り込みの結果だけが違い、作り直しで揃う)。画面も同じ関数で種類を決める
- consumer: `attach` / `detach` / `remove` の対象のファイルがまだ無ければ `WaitingError` (未着の検査は consumer に置く。tag と同じ)
- allow:
  - `add`: 大きさが 0 以上の整数 (更新日時は整数ならよい。1970 年より前は負になる)。違えば拒否 (ignored。consume で投げると broken になり、開くたびに試し直すため。tag の名前の規則と同じ)。operator も同じ検査で例外を投げる
  - `remove`: operation の user が `addedBy` と等しいか (null どうしも等しい)。判定に足した人が要るので、ファイルが無ければ `WaitingError` (message の `delete` と同じ)
  - `attach` / `detach`: 書かない (誰でも許す)

### 2. 付け外しの対象 (戻せる)

record の ID はただの文字列で、存在を検査しない (tag と同じ。architecture.md の「任意の record に使える汎用的な機能」)。消えた record の組は残り、読む口は組を返す。出すかは画面が決める。

### 3. core の読む口と復元 (戻せる)

- `getFile(fileId)`: 1 件 (名前・大きさ・更新日時・作成日時・中身の番号・足した人・登録日時。消したものは `{ id, removed: true }` だけ。無ければ null)
- `getAttached(recordIds)`: 付いていて消していないファイルを、`{ recordId, file }` の組の配列で返す (core の戻り値は JSON の値に限る。tag の `getTagsByRecordIds` と同じ形)
- 検索: `searchable` に ID・type・作成時刻を載せ、消したら外す (`@type:files` で引ける)。名前の検索 (本文の索引 `text`) は、画面を作る change で入れる
- 中身は、画面がワークスペースの中身の口 `open(blob)` で取り寄せ、`readChunk` で読む (今の口のまま)。`getFile` の名前・更新日時と合わせれば、元と同じ File を作れる (ユーザーが判断する点の 2)。保存の口は画面の change
- 中身を読むのは足す端末と開く画面だけで、consume は blob を読まない (architecture.md の「consumer に blob を読む口を渡さない」)

### 4. 足す手順 (operator。戻せる)

`add(file 情報, recordId | null, fileId | null)` は `add` を 1 つ返す。ファイルの ID は null なら UUIDv7 で作る (画面が記録の前に ID を知りたいときは渡す。公開面の operator は値を返さないため)。中身は operator の前に画面が `import` して番号を得る。名前・日時は、画面が File (と、取れれば作成日時) から取って渡す。
`import` してから operator を呼ぶまでに失敗すると、中身は記録されずに 7 日後に消える (blob の土台の決まり)。

## Risks / Trade-offs

- [作り直しと中身の削除] → 作り直しで `blobRefs` を入れ直すときに、使われなくなった中身の印が付かないかを、作るときにテストで確かめる (tasks 1.4)
- [同じ中身の別のファイル] → 片方を消しても中身は残る (ユーザーが判断する点の 4)
- [消したファイルの名前がログに残る] → ユーザーが判断する点の 4。守れない
- [ブラウザで保存したファイルの日時] → ダウンロードは更新日時を付けられない。Tauri 版で付ける (画面の change)
- [スマートフォンがすべてを取る] → 取り方の設定は keepAll にあり、画面は次の change

## Migration Plan

ビルトインに足すので、今の登録は次の起動で file を足す (change `ensure-plugins`)。今のテーブルと operation は変わらない。
