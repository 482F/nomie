## ユーザーが判断する点

2027-01-01 にユーザーが答えた: 4 点とも推奨どおり (このまま仕様にする。既定のブラウザで開く口は別の作業)。

どれも表示だけの判断で、保存した本文・operation・通信は変えない。ただ、書いた本文はこの描き方を前提に残り、後で描き方を変えると、今までの本文の見え方が変わる。

1. **Tauri 版のリンク** (Decision 3): 既定のブラウザで開く口 (Tauri の opener) がまだ無い。Windows は webview が新しい窓を既定で開かないので何も起きないが、
   Android は同じ webview の中で開き、外のページが nomie の画面を置き換えて本体も止まりうる (どちらも Tauri と wry のソースで読んだだけで、実機では確かめていない)。
   この change では、Tauri 版 (Windows も Android も) のリンクは押しても何もしない形にした。
   opener を足すことと、webview が nomie の外へ移動しないように Rust の側で止めること (種類ごと防ぐ案。下の Decision 3) は、Windows と Android での確かめが要るので、別の作業にしたい
2. **見た目と違う先のリンク** (Decision 3): `[https://bank.example/](https://evil.example/)` のように、文字と違う先へのリンクを書ける (Markdown の書き方そのもの)。
   また、似た文字の host (キリル文字の `аррӏе.com` など) を Unicode のまま書いた自動のリンクは、その見た目のまま描かれる。
   仲間の本文からこのようなリンクを押させられる。この change では、title の 1 行目に先の URL (host は punycode) を必ず出すだけにした (PC のマウスでだけ見える)。
   リンクの横に先の host (punycode) を出すなどは後から足せる
3. **今の本文の見え方の変わり方** (Decision 2): 改行のほかは CommonMark のとおりに描くので、チャットのように書いた今の本文が、次のように変わる。
   続く空白と行の頭の字下げが詰まる、行の次の行が `---` か `===` だけならその行が見出しになる、`2*3*4` の 3 が斜体になる、行の頭の `1.`・`-`・`>` が箇条書きや引用になる
4. **本文の中の `#タグ`** (Decision 5): 今は描き方を変えない (文字のまま)。後で本文の `#タグ` をタグとして描くことにすると、今 `#tag` と書いた本文も後でタグに見える

いちばん自信の無い点: Tauri 版で、押しても何もしないリンクが分かりにくいこと (開けないことを知らせる見た目は作っていない)。

## Context

本文は `TimelineItem.vue` と `NoteView.vue` が `<p class="text">{{ text }}</p>` (`white-space: pre-wrap`) で出している。
web 版のビルドしたものには CSP (`client-web/csp.ts`) があり、目的の 1 つに「本文や後の Markdown の描画からの注入を止めること」を挙げている。
ただし CSP は dev サーバと Tauri 版 (Tauri 版の CSP は別の設定) には入らず、CSP は script を止めても、要素や属性 (見た目を偽るリンク、`style`) の差し込みは止めない。
本文は同期した ally の端末が書いたものも描く (ワークスペースの仲間が書いた本文を、自分の画面で描く)。

## Goals / Non-Goals

**Goals:**

- 本文を Markdown として読みやすく描く
- 本文の中の HTML・スクリプト・危ない URL で、画面に要素・属性・処理を差し込めないようにする。CSP の有無によらない

**Non-Goals:**

- 本文の中の `#タグ` をタグとして描くこと、検索の語の強調 (別のスレッドで扱う。下の「後の機能との関係」に置き方だけを書く)
- note へのリンク・バックリンク、コードの色付け、チェックボックスの箇条書き、数式、埋め込み
- 編集中のプレビュー
- Tauri 版で外のリンクを既定のブラウザで開くこと (下の Risks)

## Decisions

### 1. 解析は markdown-it、描くのは VNode にする (HTML の文字列を作らない)

markdown-it の `parse` が返す token の並びを、Vue の `h()` で要素にする。`render` (HTML の文字列) と `v-html` / `innerHTML` は使わない。
要素は決めた表 (`elementAttributes`: p・h1〜h6・blockquote・ul・ol・li・em・strong・s・table 系・code・pre・hr・br・a) のものだけを作り、属性は要素ごとに決めたもの
(a の href・title・target・rel・class・onClick、ol の start、th・td の style の text-align) だけを付ける。表に無い token は、持っている文字だけを出す。
要素はすべて 1 つの関数 `element(tag, props, children)` で作り、その型が表の外の要素名と属性の名前を拒む。

- 理由 (破れうる不変条件「本文から、決めた表の外の要素・属性・処理が画面に入らない」): HTML の文字列を入れる形では、解析器の設定 (`html: false`) や後から足すサニタイザの抜けが、そのまま要素や属性の差し込みになる。
  要素を 1 つずつ作る形では、描き方に間違いがあっても、作れるのは表にある要素と属性だけになる
- 守る仕組み: `element` の型 (表の外の要素名と、直に書いた表の外の属性を拒む。属性の表が空の要素は props を `Record<string, never>` にする。
  広げた object の余分なキーは型で拒めない。`@ts-expect-error` で拒むことを固定した) と、
  いろいろな書き方 (HTML・危ない URL・入れ子のリンク・参照のリンク・表など 30 種) を決まった乱数で 300 通りに組み合わせて描き、
  描いた木のどの要素も表にあり、どの属性もその要素の表にあることを確かめるテスト (`render-markdown.spec.ts` の「要素と属性の表」)。
  表の外の要素 (img) と属性 (onerror) を入れると落ちることを、手で入れて確かめた
- ほかの案: markdown-it の HTML + DOMPurify。サニタイザの設定と版に安全が乗り、依存が 2 つになる。後で `#タグ` や強調を部品として差し込むのも難しい (HTML の文字列の中に Vue の部品を置けない)
- ほかの案: marked。markdown-it の方が、token の並び (開く・閉じる・中身) が素直で、この描き方に合う
- markdown-it は広く使われ、公式の npm から入れる (15.2.1。リポジトリの minimumReleaseAge で 7 日たった版。npm の provenance あり)。型を自分で持つ。
  vueutil の lockfile を OSV-Scanner で調べ、markdown-it とその依存には報告が無いことを確かめた (ほかに開発用の glob・minimatch・ws に前からの報告がある)

### 2. 書き方 (戻せる)

- CommonMark と、GFM の表・打ち消し線 (markdown-it の既定)
- 1 つの改行も改行として描く (`breaks: true`)。今の表示 (改行を保つ) と同じにし、チャットのように書いた本文が 1 行にまとまらないようにする
- 本文の中の HTML は文字のまま出す (`html: false`)
- 自動のリンクは `http://`・`https://`・`mailto:` で始まる語と、`<...>` で囲んだ URL (CommonMark の autolink) だけ
  (linkify の fuzzyLink・fuzzyEmail を切る。`setup.sh` のような語が `.sh` の TLD でリンクになり、`www.` やただのメールアドレスも拾うため)
- リンクの文字は書いたまま出す (markdown-it は既定で自動のリンクの punycode や `%XX` を Unicode の文字に直す。`https://xn--80ak6aa92e.com` がキリル文字の `аррӏе.com` に見えるので、直さない)
- 今の本文の見え方は、改行のほかは CommonMark のとおりに変わる (上の「ユーザーが判断する点」の 3)。`---` の見出し (setext) も CommonMark のまま残す
- 記号の置き換え (typographer) はしない

### 3. リンクと画像 (戻せる)

- リンクにするのは、URL として解釈でき、`http:`・`https:`・`mailto:` のもの。href には、書いたままの文字ではなく解釈した URL を入れる
  (`https:evil.example` のような形を、ブラウザはページからの相対として開くため。解釈した URL では host が punycode になる)。
  利用者名やパスワードの付いた URL (`https://bank.example%2Flogin@evil.example/`) はリンクにしない (先の host を別のサイトに見せられるため)。新しいタブで開き (`target="_blank"`)、`rel="noopener noreferrer"` を付ける
  (開いた先に nomie の画面を触らせず、参照元も渡さない)
- ほかの形 (相対の URL・`#...`・`javascript:`・`data:`・`ftp:` など) はリンクにせず、リンクの文字だけを出す。
  相対の URL は、画面によって基準が違う (hash の route) ので、note へのリンクを作るときに決める
- 画像は読み込まない。代わりの文字を「画像: <代わりの文字>」(無ければ URL) にして、画像の URL へのリンクにする
  - 理由: 本文を見るだけで外の URL に要求が出ると、本文を書いた人に見たことと IP が知られる。大きい画像で timeline の位置もずれる
  - 考え直す条件: 画像を貼って使いたいとき。file プラグインの中身 (blob) を本文から指す書き方と一緒に決める
- リンクの中のリンク (リンクの中の画像) は、外のリンクだけを残す
- title の 1 行目に、リンクの先の URL を必ず入れる (書いた title があれば、その後の行)。書いた title で先の URL を後ろに押しやれないようにする。
  文字と違う先のリンクを、PC ではマウスを置けば確かめられる (指で押す画面では出ない)
- Tauri 版: 既定のブラウザで開く口が無い。Android は 1 つのウィンドウが画面と本体を兼ね、wry は複数の窓を許さないので `target="_blank"` は今の webview の中の移動になり、
  外のページが nomie を置き換えて本体も止まりうる (client-tauri には移動と新しい窓を扱う処理が無い。Windows の WebView2 は、扱う処理が無ければ新しい窓を開かない。
  どちらも Tauri 2.13・wry 0.58 のソースで読んだ。実機では確かめていない)。
  だから部品は `openLink` を受け取れるようにし (渡すと、押したときに既定の動きを止めてそれを呼ぶ)、nomie は Tauri 版で何もしない関数を渡す (`client-web/src/ui/chat/MessageBody.vue` の 1 か所)。
  守る仕組み: `note.dom.spec.ts` (Tauri 版に見せて、本文のリンクを押すと既定の動きが止まること。web 版では止まらないこと)。
  - 種類ごと防ぐ案: 破れうる不変条件は「Android の webview は nomie の画面の外に移動しない」。これは Rust の側の移動の扱い (Tauri の `on_navigation`) で、どの経路の移動 (ほかの部品のリンク、UI プラグイン) についても 1 か所で守れる。
    この change では採らない。Rust とネイティブの変更で、Android の実機での確かめが要り、ユーザーは Windows と電話をネイティブの部分の確かめにだけ使う方針のため。opener を足す作業と一緒に行う (tasks の 3.1。勧める)。
    それまでは、外のリンクを描くほかの箇所が `openLink` を渡し忘れても、どのテストも落ちない (今は本文のほかに外のリンクを描く箇所は無い)
  - 考え直す条件: Tauri の opener (既定のブラウザで開く) を足すとき。そのときは `MessageBody.vue` の関数を opener にする

### 4. 置き場所

- 描き方 (解析の設定・要素と属性の表・リンクと画像の扱い) は vueutil の `src/components/markdown/render-markdown.ts` の 1 か所に置き、部品 `UiMarkdown` (`source` を受け取る) がそれを描く
- browser-check の台本は、timeline の本文を `innerText` で読む (`<br>` を改行として読むため。高さの変わる編集の確かめが複数行の本文を比べる)
- nomie は本文の部品 `client-web/src/ui/chat/MessageBody.vue` (`UiMarkdown` に Tauri 版の開き方を渡す) を、timeline の各件と 1 件の画面の閲覧の本文に置く。class `text` を付ける (今までのテストと確かめの台本が探す名前)
- 1 件の画面の編集の欄と、競合をまとめるときに横に出す本文 (heads と祖先) は、文字のまま (食い違いの印や書き方の記号を見せるため)
- markdown-it は vueutil の `dependencies` にする。nomie は vueutil を `link:` で入れるので、markdown-it は vueutil の node_modules から解決される (nomie の lockfile には載らない。依存の検査は vueutil の `scan:deps`)
- UI プラグイン向けの再 export (`client-web/src/ui/plugin-api.ts`) には足さない (頼まれていない。足すときは入口の名前の固定のテストを直す)

### 5. 後の機能との関係 (作らない。置き方だけ)

- 検索の語の強調: 画面の文字は、描き方の中の `leaf` で作る (text・コード・HTML の文字・画像の代わりの文字など、token の種類ごとの case)。強調は、文字を出す case で文字を分けて `<mark>` を挟む形にする (text だけに挟むと、コードの中などは強調されない)。
  比べるのは builtin-text のそろえ方 (幅・大小・空白・カナ) をした後の文字。書き方の記号は画面の文字に出ないので、記号をまたぐ語 (`**ab**c` の `abc`) は強調できない。
  検索は書いたままの本文で引くので、リンクの URL の中で当たった件は、画面に当たった所が見えない
- 本文の中の `#タグ`: CommonMark の見出しは `#` の後に空白が要るので、`#tag` は見出しにならない (`# tag` は見出し)。
  本文の `#タグ` をタグとして描くなら、markdown-it の inline の規則を足して token を作り、描き方の表に「部品を差し込む口」を足す形にする。付けたタグ (本文の外) の表示は今のまま

## Risks / Trade-offs

- Tauri 版ではリンクを押しても何も起きない (Decision 3)。開けないことを知らせる見た目は無い。opener を足すまでの形
- 検索は書いたままの本文で引くので、リンクの URL の中や記号で当たった件は、画面に当たった所が見えない
- 自動のリンクは、URL の直後に空白なしで続く日本語も URL に含める (linkify の振る舞い)。`<https://...>` か空白で区切れば避けられる
- 描くたびに解析する (件ごとに `computed`)。timeline は 500 件までなので、今は問題にしない
- 長い本文の見出しは timeline の中で大きく見える → 見出しの大きさを抑えた (h1 は 1.4em)
