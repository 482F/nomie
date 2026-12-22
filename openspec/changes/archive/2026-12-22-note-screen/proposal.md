# Proposal

## Why

message の縦の一本 ([3]) の最後 (backlog の [3] の 5「1 件の画面」)。timeline は編集済み・競合の印を出すが、message を編集・削除する画面も、競合をまとめる画面も、1 件を開くリンクも無い。
そのため、他の端末とオフラインで同じ message を直すと競合が残り続け、画面から解消できない (architecture.md の「note の版」は、マージを画面が提案すると決めている)。

backlog の項目は「chat と note の開き方、競合のマージの画面 (共通の祖先は `getVersions` の版から求める)、1 件へのリンク `r/<type>/<id>` を既定の view の画面に置き換えること」。
未決事項は 2026-12-16 と 2026-12-21 にナンさんと次のとおり決めた。

1. 開き方: UI プラグインは画面の話題ごとに 1 つで、core のプラグインと 1 対 1 でなくてよい。message の 2 つの見せ方を別の UI プラグインに分ける。
   chat (会話の流れ。今の timeline の画面を移す) と note (1 件を全面に出して読み書きする画面)。chat で 1 件を「開く」ことは、timeline をその件の位置で開くこと。`r/messages/<id>` の既定は note
2. 保存前の下書き: 今は保存しない。未保存のまま離れるときに確かめる (端末 DB に表を足すと今ある DB が開けなくなるので、移行の仕組みと一緒に後で作る)
3. Markdown: 今は本文をそのまま (改行を保って) 出す。Markdown の描画は、note のリンクとバックリンクと一緒に作る
4. マージ: 共通の祖先から行単位で合わせた案を編集欄に入れ、食い違う所は両方の行を印で囲んで残す。heads が 3 つ以上でも 1 回の保存でまとめる

ナンさんの言葉は「chat と timeline の二つの UI plugin」だったが、chat (今の timeline) と note の意味に読んで「違っていたら教えてください」と伝え、ナンさんはその返事に 👍 を付けた (2026-12-22)。

## What Changes

- **BREAKING (URL)**: message の UI プラグインを `chat` に改める。timeline の画面の URL は `message/timeline?q=...` から `chat/timeline?q=...` になり、既定の画面も変わる。
  共有した URL が変わるが、使っているのはナンさんだけで、保存するデータには残らない
- chat の timeline に引数 `at` を足す。`at` が message の ID なら、その件を中心に読んで止めた形 (追従しない) で開き、その件に印を付ける。無い件・削除した件なら、ふつうに開いて「この件は timeline にありません」を出す
- timeline の各件の作成時刻を、その件の 1 件へのリンク (`r/messages/<id>`) にする。移る前に timeline の URL の `at` をその件にしておき、戻るとその件の位置で開く
- 新しい UI プラグイン `note` と画面 `view` (引数 `id`)。1 件の message について:
  - 閲覧: 投稿者・作成時刻・本文 (改行を保つ)・編集済み・競合の印・付いているタグ。「会話の中で見る」(chat の timeline をその件の位置で開く)
  - 編集: 編集欄で本文を直し、保存で 1 つの edit を出す (bases は編集を始めたときの heads)。編集中に他の端末の edit が届いたら、本文を書き換えずに知らせる
  - 削除: 確かめてから論理削除する。削除済みの件は「削除済み」を出し、編集と削除の操作を出さない
  - マージ: heads が 2 つ以上なら、編集の代わりに「競合をまとめる」を出す。共通の祖先から行単位で合わせた案を編集欄に入れ、保存で bases をすべての heads にした edit を出す。食い違いの印が残っている間は保存できない (印を保存したデータに残さない)
  - 操作 (編集・削除・マージ) は、ログイン中のユーザに許されるとき (`can`) だけ出す
  - 未保存の編集があるまま画面を離れる (別の画面に移る・ページを閉じる) ときは確かめる
  - 無い件 (まだ届いていない・無い ID) は「この件はまだ届いていないか、ありません」
- 外枠に 1 件へのリンクの route `#/w/<server>/<ws>/r/<type>/<id>` を置く。type (テーブル定義の名前) ごとの画面の表で置き換え (履歴を増やさない)、表に無い type は「この画面はありません」
- UI プラグインの画面の部品が、今のワークスペースの中の画面・1 件へのリンクの行き先を作る口を足す (部品は URL を文字列で書かない)。1 件へのリンクにできる type (テーブル定義) の一覧を 1 か所に置き、リンクの引数と外枠の表がそれに型で縛られる
- 宣言の `target` は、空文字列の引数を URL に入れない (URL に無い引数は空文字列として読むので、意味は変わらない)

## Capabilities

### New Capabilities

- `message-note`: message の note の画面 (1 件の閲覧・編集・削除・競合のマージ、未保存で離れるときの確認)

### Modified Capabilities

- `builtin-message`: `getTimelineRange` が、範囲の新しい側の件数も読めること (`side`)

- `message-timeline`: UI プラグインの名前を chat に、引数 `at` (その件の位置で開く)、各件から 1 件へのリンク
- `ui-shell`: 1 件へのリンクの route と、type ごとの画面の表。既定の画面の URL
- `ui-plugin`: 画面の部品がワークスペースの中の行き先 (画面と 1 件) を作る口、`target` が空の引数を URL に入れないこと

## Impact

- client-web: `src/ui/message/` を `src/ui/chat/` に移して名前を改める、`src/ui/note/` を足す、`src/ui/define-ui.ts`、`src/shell/` (`url.ts`・`router.ts`・`ui-plugins.ts`)、eslint の URL の規則の対象のパス
- client-core: message の core の `getTimelineRange` に `side` を足す (下端で読み足した timeline が、上限を超えたときに新しい側を残すため)。ほかは `getMessage`・`getVersions`・`edit`・`delete` と `can` をそのまま使う
- test: `test/src/client-web/ui/message/` を chat に移し、note の composable と DOM のテスト、マージの関数のテストを足す
- `client-web/scripts/browser-check.ts`: timeline の場面の URL と、note の場面 (開く・編集・競合をまとめる・離れるときの確認)
- 依存は足さない (行単位の差分とマージは自前で書く)
- 保存するデータと operation の形式は変えない
