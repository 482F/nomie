# Review

## 結論

直してから進める。前回の指摘 (要素と属性の表を守る仕組み、`mailto:` の食い違い、見え方の変化、Tauri 版のリンク) は、どれも design か実装に反映されている。ただし、「ユーザーが判断する点」の 2 は、守りを実際より強く見せている。理由は 2 つある。title に先の URL を出す守りは、本文を書いた人が自分の title で崩せる。また、「書いたまま出す」は、似た文字の先を Unicode で直に書いたリンクを防がない。加えて、Tauri 版の「押しても何もしない」は部品ごとの JS の約束で、守る仕組みもテストも無い。

## 指摘

### title に先の URL を出す守りは、書いた人の title で崩せる

- 根拠:
  - `vueutil/src/components/markdown/render-markdown.ts:198` は、title を `${title}\n${href}` にする。書いた人の title が先に来て、本当の先の URL は最後の行になる。
  - 実行で確かめた (render-markdown.ts を node で直に読み、`vue/server-renderer` で HTML にした)。`[x](https://evil.example "https://bank.example/ &#10;&#10;&#10;&#10;z")` は、次の title になった。
    - 1 行目が `https://bank.example/`
    - その後に空の行が続き、最後が `https://evil.example`
  - title には改行を複数の行でも、`&#10;` でも入れられる。
- 確かさ: title の並びと、改行を入れられることは確かめた。ツールチップが長い title の後ろを切るかどうかは推測 (Chromium / WebView2 の上限は確かめていない)。
- 放置した場合: 「ユーザーが判断する点」の 2 と Decision 3 は、この title を唯一の守りとして示している (「PC では指を置けば確かめられる」)。その守りは、偽の URL を 1 行目に見せる形で破られる。ユーザーは、守りがあるものと思って 2 を承認する。
- 直し方 (自明な範囲): 先の URL を title の 1 行目にする。または、書いた人の title を使わない。

### 「書いたまま出す」は、似た文字のドメインを防がない。判断の 2 にこの形が載っていない

- 根拠:
  - 同じ実行で確かめた。本文に Unicode で直に `https://аррӏе.com` (キリル文字) と書くと、自動のリンクの文字は `https://аррӏе.com` のまま描かれる。href は `https://xn--80ak6aa92e.com` になる。`<https://аррӏе.com>` も `[t](https://аррӏе.com)` も同じ。
  - Decision 2 の「直さない」で防げるのは、書いた人が punycode で書いた場合だけ。人を騙したい書き手は、はじめから Unicode で書ける。
  - spec の「似た文字に直さない」のシナリオも、punycode で書いた場合だけを見ている。
- 確かさ: 確かめた。
- 放置した場合: design を読むと、似た文字で別のサイトに見せることへの対策が入ったように読める。実際には、知っているサイトに見える自動のリンクを、仲間の本文で普通に作れる。判断の 2 は「文字と違う先のリンク」だけを挙げているので、ユーザーはこの形を知らずに承認する。
- 直し方 (自明な範囲): 判断の 2 に、この形も受け入れるかを足す。受け入れないなら、先の host を punycode (href の host) で出す。

### Tauri 版の「押しても何もしない」は部品ごとの JS の約束で、守る仕組みもテストも無い。種類ごと防ぐ案を比べていない

- 根拠:
  - `client-web/src/ui/chat/MessageBody.vue:11` で、`isTauri()` なら何もしない `openLink` を渡す。守りは、この 1 つの部品の click の `preventDefault` だけ。
  - この「外へ移動させない」は、今後外のリンクを描く箇所 (note へのリンクの画面、UI プラグイン) がそれぞれ `openLink` を渡すことに頼る。それを落とす lint も型も無い。
  - 次の経路も、この約束の外にある:
    - 本文を描く部品が `UiMarkdown` を直接使う
    - 将来の別の部品が `<a target="_blank">` を描く
  - spec の「Tauri 版」のシナリオには、テストが無い。timeline.dom.spec.ts と note.dom.spec.ts に isTauri の場合のテストは無い。vueutil のテストは `openLink` の呼び出しだけを見る。それなのに、tasks の 2.2 は「spec のシナリオ」を済みにしている。
  - ダウンロード済みの crate のソースで確かめたこと:
    - Windows (WebView2) では、新しい窓の要求を既定で拒む。`wry-0.58.2/src/webview2/mod.rs:817-897` は、handler が無ければ `SetHandled(true)` にする。`tauri-2.13.1/src/webview/mod.rs:297-311` と `:863-889` は、設定が無ければ handler を None にする。client-tauri は `on_new_window` を使っていない。
    - Android は、wry に `setSupportMultipleWindows` が無い。そのため `target="_blank"` は、同じ webview での移動になる。その移動を止めるのは `shouldOverrideUrlLoading` → Rust の navigation handler (`wry/src/android/binding.rs:375-388`) だけで、client-tauri はその handler を登録していない。
  - 破れる不変条件は「Android の webview は nomie の画面の外に移動しない」。これは、Rust の `on_navigation` (Tauri の plugin の `on_navigation` の hook) で、どの経路の移動についても 1 か所で守れる。design の Decision 3 は、この案を比べていない。tasks の 3.1 で「決める」と後に回しているだけ。
- 確かさ: 仕組みとテストが無いことは確かめた。Android で外のページに置き換わることは、ソースからの推測 (実機では確かめていない)。
- 放置した場合: 今回の本文では塞がっている。ただ、次に外のリンクを描く画面が `openLink` を渡し忘れても、どのテストも落ちない。Android では、押すだけでアプリの画面が外のページに置き換わり、本体 (DB と同期) も止まる。
- 直し方 (自明な範囲): 少なくとも、isTauri の場合の MessageBody の DOM テストを足す (`globalThis.isTauri` を立てる)。種類ごと防ぐ案 (Rust の `on_navigation`) を勧めない理由を design に書く。

### `https:evil.example` のような URL は、判定と実際に開く先が違う

- 根拠:
  - `safeLinkUrl` (`render-markdown.ts:110-122`) は、基準なしの `new URL(url)` で判定し、書いたままの文字列を href にする。
  - `[x](https:evil.example)` は、判定では `https://evil.example/` になってリンクに描かれた (実行で確かめた)。
  - ところがブラウザは、ページと同じ scheme のときは、これを相対として解決する。`new URL('https:evil.example', 'https://nomie.example/app/')` は `https://nomie.example/app/evil.example` になった (node で確かめた)。
  - design の「相対の URL はリンクにしない」と食い違う。title にも、実際に開く先とは違う文字が出る。
- 確かさ: 確かめた。
- 放置した場合: 影響は小さい (同じ origin の別のパスを新しいタブで開くだけ)。ただ、後で opener を足すと、opener はこの文字列を `https://evil.example` と解釈する。そのため、web 版と Tauri 版で開く先が変わる。
- 直し方 (自明な範囲): href と title には、書いたままの文字列ではなく `parsed.href` を使う。

### spec の「HTML の属性 (style など) にならない」と、表の列のそろえの `style` が食い違う

- 根拠:
  - `specs/message-body/spec.md` は、「本文のどの部分も…HTML の属性 (イベントの属性や style など)…にならない」と書く。
  - 一方、`render-markdown.ts:239-249` は、本文の `|:-:|` から th と td に `style` (text-align) を付ける。
- 確かさ: 確かめた。
- 放置した場合: spec をこのまま archive すると、振る舞いと食い違ったまま残る。

### Decision 5 の「画面の文字は text の token の 1 か所で作る」は実装と合わない

- 根拠: 画面の文字は、1 か所ではなく次の箇所で作る。
  - `render-markdown.ts:262-297` の `text`・`text_special`・`html_inline`・`code_inline`・`fence`/`code_block`・画像の「画像: 」・`default`
- 確かさ: 確かめた。
- 放置した場合: 後で検索の語の強調を足すとき、design どおり text の token だけに挟むと、コードの中・HTML の文字・画像の代わりの文字は強調されない。今の change の振る舞いには影響しない。

### tasks の 1.1 が `scan:deps` を済みにしているが、走らせられる環境が無い

- 根拠:
  - 渡された nix の環境 (`env.sh`) で `which osv-scanner` を実行すると、何も返らなかった。前回の点検でも、`osv-scanner: command not found` で走らなかった。
  - 一方で、vueutil の lockfile には markdown-it 15.2.1 と、その依存 (linkify-it 6.1.2・mdurl 2.1.0・punycode.js 2.3.1・uc.micro 3.0.0・entities 8.1.0) が載っている。
- 確かさ: この環境に無いことは確かめた。別の環境で走らせたかどうかは分からない。
- 放置した場合: 依存の検査が済んだと思われたまま進む。

### 承認の前に実装が済んでいる (前回から変わらない)

- 根拠:
  - tasks の 1.1〜1.3 と 2.1〜2.2 が `[x]` になっている。
  - vueutil の `package.json`・`pnpm-lock.yaml`・`src/components/markdown/`・VRT の画像は、未 commit で作業ツリーにある。nomie の `MessageBody.vue`・TimelineItem.vue・NoteView.vue・2 つの DOM テストも同じ。
- 確かさ: 確かめた。
- 放置した場合: ユーザーが判断の 1〜4 で別の答えを選ぶと、両方のリポジトリで実装を戻すことになる。

## ユーザーが判断すべきなのに、design に載っていない点

- 似た文字のドメインを Unicode で直に書いた自動のリンクが、その見た目のまま描かれること (上の 2 つ目の指摘)。判断の 2 は「文字と違う先のリンク」だけを挙げ、守りは title (崩せる) だけと書いている。
- 判断の 1 の前提。Windows では、ランタイムが既定で新しい窓を拒むので、`target="_blank"` を押しても置き換わりは起きない (ソースで確かめた)。置き換わりの危険があるのは Android だけ。この前提は、「Tauri 版 (Windows も) ではリンクを開けない」を受け入れるか、Windows だけでも opener を先に足すか、の判断に関わる。design はこの区別をしていない。

## 確かめられなかったこと

- 次のことは実機で確かめていない (ソースからの推測):
  - Android で、`preventDefault` の無いリンクを押すと外のページに置き換わること。
  - Tauri の既定で、Android に navigation handler が登録されないこと (`tauri-runtime-wry` のソースは手元に無い)。
- Chromium・WebView2 のツールチップが、長い title や多い行を切るかどうか。
- `element` の型が、表の外の要素名と属性を実際に拒むこと。design の「手で入れて確かめた」は、再現していない。
- vueutil の `scan:deps` (osv-scanner が無い)。
- 次のものは走らせていない:
  - nomie の `pnpm run test` の全体・`test:yield`
  - browser-check
  - vueutil のブラウザのテストと VRT
- 走らせたもの:
  - vueutil: `type-check`、`vitest --project unit src/components/markdown` (20 件通過)、変更した箇所の eslint
  - nomie: `type-check`、変更した 3 ファイルの eslint

いずれもエラーは無かった。
