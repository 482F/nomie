# Design

## ユーザーが判断する点

形式 (プラグインの名前・operation の body・その検査) は、ログと各端末に残るので戻せない。

1. **プラグインの名前は `file`、type は `add`・`attach`・`detach`・`remove`** (戻せない)。勧める案
   - `add`: ファイルの ID (UUID)・名前・種類 (MIME)・大きさ (バイト)・中身 (blob の番号)・プレビュー (無ければ null)・画像の幅と高さ (画像でなければ null)・**付ける record の ID (無ければ null)**
     - 足すことと付けることを 1 つの operation にする (1 つのトランザクションで記録する)。別々の operator にすると、間で落ちたときにどこにも付いていないファイルが残り、keepAll の既定ではその中身をすべての端末が取り続ける。
       今の definer では、1 つの operator が自分の別の type を続けて出す口が無い (続けられるのはほかのプラグインの operation だけ)
     - 付けた組は、その `add` の (lamport, id) で後勝ちの比較に入る (後の `detach` で外れる)
   - `attach` / `detach`: (ファイル, record) の組の付け外し。組ごとに後勝ち (tag の付け外しと同じ)。1 つのファイルを後から別の record に付けるのにも使う
   - `remove`: ファイルを消す (下の 3・4)
   - 名前の変更は入れない (要るときに type `rename` を足す。type を足すだけなら版は上がらない)
2. **プレビューの形と上限** (戻せない)。勧める案: 画像だけ、長い辺 64 px の JPEG (品質 0.6) の data URL を body に入れ、4096 文字を超えたら入れない (null)
   - architecture.md の「大きい中身は blob にしてログの外に置く」の「body には参照とプレビュー (画像の荒いサムネイル) を入れ、読み込む前はプレビューを出す」に従う
   - 2026-12-25 に PC の Chromium (headless) で測った: 写真のような画像で約 2,200 文字、図で約 1,500 文字、いちばん悪い乱雑な画素の正方形で 3,247 文字。ほかのブラウザと実機の webview は測っていない
   - **上限と接頭辞 (`data:image/jpeg;base64,`) は、後から下げられない**: 下げると、前に許した operation を持つ端末と、作り直した端末で食い違う。上げると、更新していない端末はそれを拒む (ignored)。
     ignored は後から試し直さないので、上げた後に古い端末が拒んだ `add` は、その端末を更新しても、作り直すまで食い違ったままになる。
     大きいプレビューが要るときは、`add` を変えずに、プレビューを付け直す type を足す (64 px のプレビューはログに残り続ける)
   - 幅と高さは、画像の向き (EXIF) を当てた後の、見た目の大きさ
   - 代償: 画像 1 枚につき、ログに最大 4 KiB 増える (全端末)。動画・PDF・音声のプレビュー (曲名など) は入れない (要るときに type を足す)
   - 比べた案: プレビューも blob にする (ログは増えないが、読み込む前に出せない。keepAll で取り寄せる対象が倍になる)
3. **消せるのは、ファイルを足した人だけ**。勧める案
   - `remove` は、中身を全端末から物理的に消す (7 日後) ので、作り直しでも後から届く operation でも戻らない、ただ 1 つの操作になる。message の `edit` と `delete` が投稿者だけなのと同じく、足した人 (`add` の user) だけに許す
   - 付け外しは誰でもできる (付け直せば戻る)
   - 限界: `lamport` は送り手が付けるので、小さい `lamport` の `add` を同じ ID で送る不正な端末は、他人のファイルの足した人になり、中身を全端末から消せる (message の投稿者と同じ限界。参加している端末は信頼する前提)
   - 比べた案: メンバーの誰でも消せる (他人の付けたファイルを、他人が全端末から消せる)
4. **「消す」で残るもの** (戻せない)。勧める案: 中身だけを消し、`add` の operation (名前・種類・大きさ・プレビュー) はログに残る
   - 理由: ログは追記だけで、operation を消す口が無い (同期と作り直しがログに頼る)。中身は blob の規則で、使う record が無くなって 7 日後に各端末から消える
   - 代償: 消したファイルの名前とプレビューは、ワークスペースのログを持つ全端末に残る。消したいものが名前やプレビューにあるときは守れない
   - 同じ中身を別のファイルとしても足していれば、片方を消しても中身は残る (番号は中身から決まり、使う record が 1 つでもあれば消えない)
5. **message を消したときの添付は消さない** (戻せる)。勧める案
   - message の `delete` で、付いていたファイルは消えない (組は残り、画面は消えた message の添付を出さない)。ファイルとしては残り、ほかの record に付け直せる
   - 理由: message は file を知らない (architecture.md の「任意の record に使える汎用的な機能」。依存は一方向)。file が message の削除を見るには、file が message に依存することになる
   - 消したいときは、画面が message の `delete` と一緒にファイルの `remove` を呼ぶ (次の change の画面で、確かめのダイアログに「添付も消す」を置くかを決める)
6. **手元に置く既定は keepAll の既定** (戻せる)。従量制でない回線のときに、すべての端末がすべての中身を取る
   - 代償: スマートフォンも、ワークスペースのすべてのファイルを取る。空きが 1 GiB を切ると取らない (blob の土台の決まり)。取り方の設定 (いつでも・従量制でないとき・求めたものだけ) は keepAll にあり、画面は次の change

戻せる判断 (勧める案で書いてある):

- ファイルの ID は足す端末が作る UUID (Decision 1)
- 未着の検査は consumer に置く (allow に置くと、`can` が足す前のファイルを見て常に偽になる。tag と同じ) (Decision 1)
- 付け外しは消した後も後勝ちのまま適用し、読む口が消した印で絞る (届く順によらずテーブルが同じになる) (Decision 1)
- プレビューを作る処理は client-web に置き、client-core は形を allow で検査して、不正なものは ignored にする (Decision 3)
- core の読む口: ID で 1 件、record に付いたファイルの一覧 (record の ID をまとめて受け取り、組の配列で返す) (Decision 4)
- 名前の検索 (本文の索引 `text`) は、画面を作る change で入れる (今入れると、語の検索に、まだ描けないファイルの件が混ざる) (Decision 4)
- 付け外しの対象の record の存在は検査しない (tag と同じ) (Decision 2)

いちばん自信の無い点: 64 px のプレビューで、timeline の小さな表示に足りるか。画面を作るまで確かめられない (足りなければ、プレビューを付け直す type を足す)。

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
- 画像は、中身を取る前にプレビューを出せる

Non-Goals:

- 画面 (添付の選択と D&D、timeline と note での表示、取り方の設定、進み具合)。次の change
- 名前の変更、動画・PDF・音声のプレビュー、中身の全文索引
- ログから `add` の operation を消すこと

## Decisions

### 1. テーブルと type (戻せない。ユーザーが判断する点の 1・3)

- `files`: `id` (主キー)・`name`・`mediaType`・`size`・`blob`・`preview`・`width`・`height` (この 7 つは null 可。`remove` で空にするため)・`addedBy` (`add` の user)・`removed` (boolean)・`operationId`・`lamport` (どの `add` の値かの比較用)
  - 同じ ID の `add` が重なったら (起きないはず)、(lamport, id) の前の `add` を残す。後の `add` は何も書かずに (組も付けずに) applied にする。
    前の `add` が後から届いたら、consumer は `RebuildRequiredError` を投げ、file をログから作り直す (architecture.md の「allow が読む事実を、ログの順で前の operation が書き換えるなら作り直す」。message の `post` と同じ)。
    `remove` の allow が読む `addedBy` も、作り直しでログの順に評価し直されるので、届く順によらない
  - `remove` は `removed` を立て、中身の列 (`name`・`mediaType`・`size`・`blob`・`preview`・`width`・`height`) を空 (null) にし、`blobRefs` を空にする。残すのは `id`・`addedBy`・`removed`・比較の列だけ
- `fileRecords`: (`fileId`, `recordId`) を主キーにし、`attached` (boolean)・後勝ちの比較の列 (tag の `tagRecords` と同じ) を持つ。外した組も行を残す
  - `add` の付ける record の ID が null でなければ、その `add` で組を付ける (比較はその `add` の (lamport, id))
  - 付け外しは、ファイルが消した後でも、後勝ちのまま適用する。読む口が `removed` で絞る (消した後に届いた `attach` を「何もしない」にすると、ログの順の replay と届いた順でテーブルが食い違う)
- body:
  - `add`: `{ fileId: ref(files.id), name: string, mediaType: string, size: integer, blob: lazy, preview: nullable(string), width: nullable(integer), height: nullable(integer), recordId: nullable(string) }`
  - `attach` / `detach`: `{ fileId: ref(files.id), recordId: string }`
  - `remove`: `{ fileId: ref(files.id) }`
- consumer: `attach` / `detach` / `remove` の対象のファイルがまだ無ければ `WaitingError` (未着の検査は consumer に置く。tag と同じ)
- allow:
  - `add`: プレビューの形 (Decision 3) と、大きさが 0 以上の整数。違えば拒否 (ignored)
  - `remove`: operation の user が `addedBy` と等しいか (null どうしも等しい)。判定に足した人が要るので、ファイルが無ければ `WaitingError` (message の `delete` と同じ)
  - `attach` / `detach`: 書かない (誰でも許す)

### 2. 付け外しの対象 (戻せる)

record の ID はただの文字列で、存在を検査しない (tag と同じ。architecture.md の「任意の record に使える汎用的な機能」)。消えた record の組は残り、読む口は組を返す。出すかは画面が決める。

### 3. プレビューの検査と、作る場所 (検査の形は戻せない。ユーザーが判断する点の 2)

- client-core: `add` の operator は、プレビューが `data:image/jpeg;base64,` で始まり全体が 4096 文字以下の文字列か null でなければ例外を投げる (形の検査は 1 つの関数にし、operator と allow が使う)。
  ほかの端末から届いた不正なものは allow で拒否して ignored にする (consume で投げると broken になり、開くたびに試し直すため。tag の名前の規則と同じ)
- client-web: `src/ui/file/preview.ts` に、File からプレビューと幅・高さを作る関数を置く (`createImageBitmap` (向きを当てる) と `OffscreenCanvas` の JPEG。読めなければ null。4096 文字を超えたら null)。画面の部品は次の change
- 中身を読むのは足す端末だけで、consume は blob を読まない (architecture.md の「consumer に blob を読む口を渡さない」)

### 4. core の読む口 (戻せる)

- `getFile(fileId)`: 1 件 (消したものは `{ id, removed: true }` だけ。無ければ null)
- `getAttached(recordIds)`: 付いていて消していないファイルを、`{ recordId, file }` の組の配列で返す (core の戻り値は JSON の値に限る。tag の `getTagsByRecordIds` と同じ形)
- 検索: `searchable` に ID・type・作成時刻を載せ、消したら外す (`@type:files` で引ける)。名前の検索 (本文の索引 `text`) は、画面を作る change で入れる
- 中身は、画面がワークスペースの中身の口 `open(blob)` で開く (手元に無ければ取り寄せる。今の口のまま)

### 5. 足す手順 (operator。戻せる)

`add(file 情報, recordId | null)` は `add` を 1 つ返す。中身は operator の前に画面が `import` して番号を得る。
`import` してから operator を呼ぶまでに失敗すると、中身は記録されずに 7 日後に消える (blob の土台の決まり)。

## Risks / Trade-offs

- [ログが増える] → 画像 1 枚につき最大 4 KiB。数千枚で数 MB。受け入れる
- [作り直しと中身の削除] → 作り直しで `blobRefs` を入れ直すときに、使われなくなった中身の印が付かないかを、作るときにテストで確かめる (tasks 1.4)
- [同じ中身の別のファイル] → 片方を消しても中身は残る (ユーザーが判断する点の 4)
- [消したファイルの名前がログに残る] → ユーザーが判断する点の 4。守れない
- [スマートフォンがすべてを取る] → 取り方の設定は keepAll にあり、画面は次の change

## Migration Plan

ビルトインに足すので、今の登録は次の起動で file を足す (change `ensure-plugins`)。今のテーブルと operation は変わらない。
