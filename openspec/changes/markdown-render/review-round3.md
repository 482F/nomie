# Review

## 結論

直してから進める。前回 (round 2) の指摘は、どれも design か実装に反映されている。title の並び、解釈した href、Tauri 版の DOM テスト、`on_navigation` の案の比較、spec の style、`leaf` の記述が該当する。
ただし、残っている点が 2 つある。

- 「ユーザーが判断する点」の 2 と Decision 3 の守り (title の 1 行目で先を確かめられる) は、URL の userinfo (`https://bank.example%2Flogin@evil.example/`) で崩れる。
- Decision 1 の「`element` の型が表の外の属性を拒む」は、25 要素のうち 19 要素では成り立たない。

どちらも直し方は小さい。

## 指摘

### title の 1 行目の「先の URL」は、userinfo で別のサイトに見せられる

- 根拠:
  - `vueutil/src/components/markdown/render-markdown.ts:110-124` の `safeLinkUrl` は、`parsed.href` をそのまま返す。userinfo (`user:pass@`) を外さず、拒みもしない。
  - render-markdown.ts を node で直に読み、`vue/server-renderer` で描いて確かめた。
    - `[銀行](https://bank.example%2Flogin@evil.example/)` は、href と title の 1 行目がどちらも `https://bank.example%2Flogin@evil.example/` になった。開く先は `evil.example`。
    - `[x](https://user:pass@evil.example/)` も、userinfo を付けたまま描かれた。
- 確かさ: 描いた結果は確かめた。人がこの title を bank.example と読み違えるかは推測。ただ、知られたフィッシングの形ではある。
- 放置した場合: 判断の 2 は「title の 1 行目に先の URL (host は punycode) を必ず出す」ことを守りとして示している。ユーザーは、PC なら先の host を確かめられると思って承認する。実際には、1 行目の先頭に任意の ASCII のドメインに見える文字を置ける。
- 直し方 (自明な範囲): `parsed.username` か `parsed.password` が空でない URL はリンクにしない。または、userinfo を外した URL を href と title にする。

### `element` の型は、属性を持たない要素 (p・h1〜h6・code・br など 19 種) と、要素名が union のときに、表の外の属性を拒まない

- 根拠:
  - render-markdown.ts をそのまま /tmp に写し、vueutil の tsc (strict) で次の呼び出しを型検査した。
  - 拒まれたもの:
    - `element('ol', { href })`
    - `element('a', { onerror })`
    - `element('img', {})`
  - 拒まれなかったもの (エラーが出ない):
    - `element('p', { onerror: 'x' })`。`// @ts-expect-error` を付けた `element('p', { href })` も「Unused '@ts-expect-error'」になった
    - `declare const t: ElementName; element(t, { href: 'x' })`
  - 理由は 2 つある。
    - 属性の表が空の要素では、`ElementProps<T>` が `Partial<Record<never, unknown>>`、つまり `{}` になる。`{}` には余分なキーの検査が効かない。
    - render-markdown.ts:253 の `element(tag, {}, children)` のように要素名が union のときは、T が union になる。すると、全要素の属性の和が許される。
  - design の Decision 1 は「`element` の型 (表の外の要素名と、直に書いた表の外の属性を拒む…)」と書く。render-markdown.ts:7 と :64 のコメントも同じ。例外として挙げているのは、広げた object だけ。
- 確かさ: 確かめた。
- 放置した場合:
  - 描いた結果は、実行時のテスト (`render-markdown.spec.ts` の「要素と属性の表」) が守る。そのため、今の振る舞いに穴は無い。
  - ただ、守る仕組みとして型を数えている部分は、書いただけの約束になる。後で `leaf` に case を足すとき (`#タグ`・`<mark>`)、p・code などに属性を付けても、型では落ちない。組み合わせの入力にその形が無ければ、テストでも落ちない。
- 直し方 (自明な範囲): 空の表の要素の props を `Record<string, never>` にする。union で呼ばない形にする。あるいは、design とコメントを「型は要素名だけを拒む。属性は実行時のテストが守る」に直す。

### browser-check の「読んでいる件の上の編集」のシナリオが、複数行の本文を textContent で比べていて、この change で通らなくなる

- 根拠:
  - `client-web/scripts/browser-check.ts:400` は、各件の本文を `item.querySelector('.text')?.textContent` で読む。
  - `:1493-1504` は、8 行の `longText` で編集し、`texts(layout).includes(longText)` になるまで待つ。
  - この change では、改行は `<br>` で描かれる (`render-markdown.ts:270-272`)。`<br>` は textContent に改行を出さないので、読めるのは `edited line 0edited line 1…` になる。一致しないまま時間切れになる。
  - nomie の `timeline.dom.spec.ts` は、同じ理由で `itemTexts` を `<br>` を改行に戻す形に直している (diff)。一方、台本は直していない。
  - design の Decision 4 は「class `text` を付ける (今までのテストと確かめの台本が探す名前)」とだけ書く。
- 確かさ: コードを読んで確かめた。browser-check は走らせていない (サンドボックスの中では chromium が起動しない)。
- 放置した場合: tasks の 2.3 の browser-check がこのシナリオで落ちる。そのとき、待ち時間を延ばすか期待を緩めて直すと、高さが変わる編集の確かめが崩れる。
- 直し方 (自明な範囲): 台本の本文の読み方を `innerText` にするか、timeline.dom.spec.ts と同じく `<br>` を改行として読む。2.3 の前に tasks に足す。

### 承認の前に実装が済んでいる (round 1・2 から変わらない)

- 根拠:
  - tasks の 1.1〜1.3 と 2.1〜2.2 が `[x]` になっている。
  - 次のものが、未 commit で作業ツリーにある (`git status`)。
    - vueutil: `package.json`・`pnpm-lock.yaml`・`src/components/markdown/`・VRT の画像 4 つ
    - nomie: `MessageBody.vue`・TimelineItem.vue・NoteView.vue・DOM テスト 2 つ
- 確かさ: 確かめた。
- 放置した場合: 判断の 1〜4 で別の答えになると、両方のリポジトリで戻すことになる。

## ユーザーが判断すべきなのに、design に載っていない点

- 判断の 2 で受け入れる形に、ASCII だけで作れる userinfo の形 (`https://bank.example%2F…@evil.example/`) が入っていない。title の 1 行目でも、先の host を見誤らせられる (上の 1 つ目の指摘)。直すなら判断ではなく実装の修正で済む。直さないなら、判断の 2 に載せる。

## 確かめられなかったこと

- vueutil の `scan:deps`:
  - 渡された nix の環境で `which osv-scanner` を実行すると、何も返らなかった。
  - design の Decision 1 は「OSV-Scanner で調べ…報告が無いことを確かめた」と書くが、どの環境で走らせたかは分からない。
- Android (moto g24) での描画の時間:
  - この機械の node で、3 段落ほどの本文 500 件を VNode にすると、約 45 ms だった (DOM の描画は含まない)。
  - 電話で timeline を開く時間がどれだけ延びるかは測っていない。
- Tauri 版で、userinfo 付きの URL や長い title を、WebView2 のツールチップがどう出すか。
- 次のものは走らせていない:
  - nomie の `pnpm run check` の全体・`test:yield`
  - browser-check
  - vueutil のブラウザのテストと VRT
- 走らせたもの (どれも通った):
  - vueutil: `vitest --project unit src/components/markdown` (23 件)
  - nomie: 変更した 5 ファイルの eslint と、`note.dom`・`timeline.dom` (48 件)
