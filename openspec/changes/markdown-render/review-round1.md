# Review

## 結論

直してから進める。描き方そのもの (VNode で組み、`v-html` を使わない) は妥当で、web 版での注入の防ぎは確かめられた。ただ、「表に無い要素・属性にならない」という中心の保証を機械で守るものが無い。また、Tauri 版 (特に画面と本体を 1 つのウィンドウで兼ねる Android) でリンクを押したときの振る舞いを、確かめないまま「後の課題」にしている。

## 指摘

### Tauri 版でリンクを押したときに起きうることの見積もりが狭く、確かめるタスクも無い

- 根拠:
  - design の Risks は、起きうることを「何も起きない / webview の新しい窓」の 2 つとしている。
  - `client-tauri/src-tauri` を `on_navigation`・`on_new_window`・`new_window`・`opener`・`SupportMultipleWindows`・`shouldOverrideUrlLoading`・`onCreateWindow` で grep したところ、該当は 0 件だった。移動と新しい窓を扱う処理はどこにも無い。
  - nomie の CLAUDE.md によると、Android 版は 1 つのウィンドウ (`main`) が画面と本体を兼ねる。
  - Android System WebView は、複数の窓を許していない (既定の設定) と、`target="_blank"` のリンクを今の WebView の中で開く。Tauri の既定の移動の扱いがこれを許すなら、外のページが nomie のウィンドウを置き換え、本体 (DB と同期) も一緒に落ちる。
  - Windows では、WebView2 が既定のふるまいで、Tauri の管理の外に窓を開くことがありうる。
  - tasks の 2.3 は browser-check (web 版) だけで、Tauri 版・実機での確かめが無い。
- 確かさ: 移動の扱いが無いことは確かめた。押したときに実際に何が起きるかは推測 (Tauri 2.13 と wry 0.58 のソースが手元に無く、実機でも試していない)。
- 放置した場合: ally が書いたリンクを Android で押すと、アプリの画面が外のページに置き換わり、本体が止まるおそれがある。押しただけで起きるので、仲間の投稿 1 つでアプリを使えなくする (戻れないなら再起動が要る) こともできる。
- 直し方 (自明な範囲): archive の前に moto g24 と Windows で 1 回押して確かめるタスクを足す。置き換わるなら、opener を足すまで Tauri 版ではリンクを押しても何もしないようにする。

### 「表に無い要素・属性にならない」を守る仕組みが無い。design の「型と表で閉じる」は実装と合わない

- 根拠:
  - `vueutil/src/components/markdown/render-markdown.ts` の `allowedTags` を見るのは `close()` だけ。
  - `leaf()` と `linkNode()` は、`h('br')`・`h('code')`・`h('pre')`・`h('hr')`・`h('p', …)`・`h('a', …)` を表を通さずに作る。表には code・pre・hr・br・a が載っておらず、design の Decision 1 の表と食い違う。
  - `h()` はどんな文字列の要素名も受け取るので、型も何も守らない。
  - 属性も、`token.attrs` を広げないことはコードの書き方に頼っている。
  - テスト (`render-markdown.spec.ts`・`UiMarkdown.browser.spec.ts`) は、決まった入力の出力を比べるか、`img` と `script` が無いことを見るだけ。描いた木のどの要素も表にあり、どの属性も要素ごとの表にある、という一般の検査は無い。
- 確かさ: 確かめた。
- 放置した場合: `leaf()` に新しい case を足したり (`#タグ` を描く口や、強調の `<mark>` を足すとき)、markdown-it を上げて token の種類が増えたりすると、表に無い要素や属性ができても、どのテストも落ちない。spec の「決めた表に無い要素にならない」は、書いただけの規約になる。
- 直し方 (自明な範囲): 要素と属性の表を 1 か所に置き、要素はすべてそれを通して作る。多様な入力を描いた木をたどって、表との一致を確かめるテストを足す。

### 見た目を偽るリンクを防がず、自動のリンクでは書いた文字と違う文字を出す

- 根拠:
  - design の Context は、CSP が止めないものとして「見た目を偽るリンク」を挙げ、この change が扱うように読める。実際には、`[https://bank.example/](https://evil.example/)` は、その文字のままで別の先へのリンクになる (下の実行で確かめた)。title を出すほかに、先を見せる仕組みは無い。
  - さらに markdown-it の `normalizeLinkText` は、自動のリンクの文字を書き換える。`https://xn--80ak6aa92e.com` は `https://аррӏе.com` (キリル文字で apple に見える) と描かれ、`https://example.com/%E3%81%82` は `https://example.com/あ` と描かれる。
  - 確かめ方: render-markdown.ts を `node` で直接読み、`vue/server-renderer` で HTML にした。
- 確かさ: 確かめた。
- 放置した場合: ally の書いた本文で、知っているサイトに見えるリンクを押させられる。自動のリンクは、本文を書いた人が punycode で書いても、見る人には Unicode の似た文字で見える。design の 5 の「検索の語の強調は text の token の文字で比べる」も、この書き換えた文字と検索で引く書いたままの本文が食い違う。

### spec・design と実装の食い違い: `mailto:` を自動でリンクにする

- 根拠:
  - design の 2 は「自動のリンクは `http://`・`https://` で始まる URL だけ」と書いている。spec は「それ以外の形 (…メールアドレス…) は自動でリンクにしない」と書いている。
  - 実行すると、本文 `mailto:a@example.com` は mailto のリンクになった。`<a@example.com>` (CommonMark の autolink) も mailto のリンクになった。
  - linkify-it の `mailto:` の schema は、`fuzzyEmail: false` では止まらない。テストは `a@example.com` だけを見ている。
- 確かさ: 確かめた。
- 放置した場合: 影響は小さい。spec がこのまま archive されると、振る舞いと食い違ったまま残る。

### 今の本文の見た目の変わり方を、改行のほかは書いていない

- 根拠:
  - 今まで本文は `white-space: pre-wrap` で出していた。この change は timeline の `.text` のその指定を消し、note では競合のまとめだけに残した (`git diff`)。
  - そのため、次のように見た目が変わる (下の実行で確かめた):
    - 続く空白と、行の頭の字下げが詰まる。`a\n    code?` は `a<br>code?` になる。
    - 行の次の行が `---` か `===` だけなら、その行が見出しになる。`了解\n---` は `<h2>了解</h2>` になる。
    - `2*3*4` の 3 が斜体になる。
  - design が書くのは「1 つの改行を保つ」ことだけ。
- 確かさ: 確かめた。
- 放置した場合: 戻せる表示の変化なので重くない。ただ、ユーザーはチャットのように書いた既存の本文が崩れることを知らずに承認する。

### 承認の前に実装が済んでいる

- 根拠:
  - tasks の 1.1〜1.3 と 2.1 が `[x]` になっている。
  - vueutil の `package.json` と `pnpm-lock.yaml` は変更済みで、`src/components/markdown/` と VRT の画像もある。nomie の TimelineItem.vue・NoteView.vue・テストも変更済み (いずれも未 commit)。
  - ルートの CLAUDE.md の流れは、design の点検 → ユーザーの確認 → 実装の順。
- 確かさ: 確かめた。
- 放置した場合: ユーザーは「提案」として読むが、依存の追加も含めて作業ツリーはもう変わっている。差し戻すなら、どちらのリポジトリも戻す必要がある。

## ユーザーが判断すべきなのに、design に載っていない点

- design に「ユーザーが判断する点」の節と「いちばん自信の無い点」が無い (ルートの CLAUDE.md の「提案の出し方」)。
- Markdown の書き方は、実質的に保存する本文の形式になる。本文は同期され、仲間も書く。`breaks: true` や、後で本文の `#タグ`・note へのリンク・チェックボックスに意味を持たせることは、コードでは戻せる。ただ、その書き方を前提に書かれた本文は残り、後で変えると既存の本文の見え方が変わる。design は 2・3 を「戻せる」とだけ書いている。`#タグ` を後で本文の中のタグとして描くかどうか (描くなら、今 `#tag` と書いた本文は後でタグになる) は、今決めるか、少なくとも知った上で承認する点。
- 見た目を偽るリンクをどこまで許すか (上の指摘)。リンクの先の host を横に出す、punycode のまま出す、などの案は戻せる。ただ、「仲間の本文から、見た目と違う先のリンクを押させられる」ことを受け入れるかは、ユーザーの判断。
- Tauri 版 (特に Android) でリンクを押したときに起きうること (上の指摘)。確かめる前に進めてよいか。

## 確かめられなかったこと

- Tauri 2.13 / wry 0.58 の既定の移動・新しい窓の扱いと、Android と Windows で `target="_blank"` を押したときに実際に起きること (ソースも実機も無い)。
- vueutil の `pnpm run scan:deps`。渡された nix の環境 (`/mnt/project-files/nomie-env`) に osv-scanner が無く、`osv-scanner: command not found` で走らなかった。
- 次のものは走らせていない: nomie の `pnpm run check` の全体、`test:yield`、browser-check (ビルドしたものの CSP の違反)、vueutil のブラウザのテストと VRT。走らせたのは nomie の `note.dom.spec.ts` と `timeline.dom.spec.ts` (46 件とも通った)。
- 次のことは確かめた: Vue が 1 つにまとまること。dev サーバの解決では vueutil の `render-markdown.ts` からも nomie の `.vite/deps/vue.js` に解決され、`vite build` の出力にも Vue の版の文字列は 1 つだけだった。そのため、部品の `computed` が別の Vue の反応性で動く心配は無いと判断した。同じ件の `source` が変わったときの描き直しを nomie の画面で見るテストは無い。
