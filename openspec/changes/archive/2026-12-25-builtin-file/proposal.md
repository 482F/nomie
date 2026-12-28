# Proposal

## Why

中身 (blob) の土台 (change `blob-store`) と、今の登録にビルトインを足す口 (change `ensure-plugins`) ができた。使うプラグインがまだ無いので、ファイルを添付できない。
`document/backlog.md` の「遅延読み込みと添付ファイル」の 3 (file プラグイン)。画面 (同じ節の 4) は次の change にする。

## What Changes

- ビルトインのプラグイン `file` を足す。`keepAll()` を使う最初のプラグイン
  - ファイルの record: 名前・大きさ・元の更新日時・元の作成日時 (取れるときだけ)・中身 (blob)。中身のバイト列から取れない情報だけを持ち、元と同じファイルに戻せるようにする
  - プレビュー・サムネイル・EXIF は持たない (後で作る image か media のプラグインが扱う。2026-12-25 のユーザーの指示)
  - 足すときに 1 つの record に付けられ、後から任意の record に付け外しできる (record の ID はただの文字列。tag の付け外しと同じ形。message は file を知らない)
  - 消す: 足した人だけ。ファイルの record を消し、中身を使う record から外す (中身は blob の規則で 7 日後に各端末から消える)
- consume は blob を読まない。名前・日時は、足す端末の画面が File から取って operator に渡す
- message の `post` の body は変えない (版を上げると、upcaster がまだ無いので今のワークスペースが開けない)
- `builtinPluginDefs` に足すので、今の登録にも、次の起動で足される (change `ensure-plugins`)

## Capabilities

### New Capabilities

- `builtin-file`: ビルトインの file プラグイン (ファイルの record、付け外し、消す、手元に置く)

### Modified Capabilities

(なし。ビルトインの一覧と形式の固定ファイルに足すだけ)

## Impact

- `client-core/src/plugin/builtin/file/` (新しい)、`plugin/builtin/index.ts`、形式の固定ファイル (`file/format.json`)
- test: file プラグインのテスト、収束のテスト、ビルトインの形式の固定
