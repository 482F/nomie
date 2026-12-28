# Review

## 結論

このまま進めてよい。前の点検の重い指摘 (前の版に戻した後の作り直し、作らずに終えたときの再読み込みの案内) は直っており、残る指摘は小さい (フォルダ名に空白か `@` があると作り直せない、前の形の記録で描画が落ちうる、戻すと取り込み元も戻ることが spec に無い)。本物の GitHub の振る舞いは未確認のままだが、design の「確かめていない前提」と tasks 4.5 に載っている。

## 指摘

### フォルダ名に空白か `@` があると、記録した指定が読み直せず、「GitHub から作り直す」が壊れる

- 根拠: `/tree/` の URL はパーセント符号化を戻してフォルダにする (`client-web/src/user-plugins/build/source.ts` の `parseGithubSource`) が、記録する短い形 (`githubLabel`) を読む正規表現は、フォルダに空白も `@` も許さない。
  `node /tmp/critic/rt.ts` で確かめた:
  - `https://github.com/a/b/tree/main/my%20plugin` → 記録 `a/b/my plugin@main` → 読み直すと `not a GitHub repository`
  - `https://github.com/a/b/tree/main/x%40y` → 記録 `a/b/x@y@main` → 読み直すと `{ ref: 'y@main', path: 'x' }` (別の指定になり、取ると「no branch, tag or commit named y@main」)
    design Decision 3 の「表示と読みが往復する (テストで確かめる)」は、テストの 3 つの例 (ASCII で空白も `@` も無い) でしか確かめていない
- 確かさ: 確かめた
- 放置した場合: そういう名前のフォルダは、最初の取り込みは通るが、作り直しが常に失敗する。`482f/nomie-plugins` の `plugins/<名前>/` を ASCII の名前にしている間は起きない。
  直し方は、`parseFolderPath` で空白と `@` を含むフォルダを断る (読む口が 1 つなので、往復できない指定を最初に入れない)

### 前の形の記録 (`previous` の項目に `source` が無い、github の `source` に `tree` が無い) で、戻すか描画すると落ちる

- 根拠: `CopyRecord['previous'][number]` に必須の `source` を足したが、`client-core/src/user-plugin/shelf.ts:108` の `isRecord` は `source` も `previous` の中身も見ない。
  前の形の記録で `rollback` すると `source: back.source` が `undefined` になって `current.json` に書かれ、`PluginsPanel.vue` の `sourceLabel(copy.record.source)` が `source.kind` で TypeError になる (一覧の描画が落ちると、画面から写しを消すこともできない)。
  github の記録に `tree` が無い場合も `source.tree.slice` で同じく落ちる (前の点検の指摘。直っていない)。
  design Decision 4 は「このブランチはまだ端末に入っていないので移しの処理は作らない」とする
- 確かさ: コードは確かめた。前の形の記録が実際の端末にあるかは推測 (1 段目のブランチ `user-plugins` は GitHub に上がっていて、Tauri 版はプラグインの画面を出さないが、ユーザーが web 版の dev サーバかビルドしたもので写しを取り込んだかは分からない。12-26 の WSL での GitHub の確かめは manifest が無いところで止まっている)
- 放置した場合: 前の形の記録が無ければ害は無い。あれば、戻したときに画面が開けなくなり、OPFS を手で消すしかない。
  守る仕組みが無いので、次に記録の形を変えたときも型検査とテストは気づかない。直し方は、`isRecord` で `source` と `previous[].source` の形を見て、合わない記録を読み込みの失敗 (か取り込み元が不明) として扱うこと

### 「前の版に戻すと取り込み元も戻る」が spec に無く、1 段目の spec と画面の文言は「戻るのはコードだけ」のまま

- 根拠: 振る舞いを変えたのは 1 段目の capability (`openspec/changes/user-plugins/specs/user-plugin/spec.md:78` の「写しの置き場所」、Scenario「前の版に戻す」は「写しは版 1 を読む」だけ) だが、
  この change の spec の差分 (`specs/user-plugin-build/spec.md`) にも、まだ archive していない `user-plugins` の spec にも載っていない。
  `openspec/changes/user-plugins/specs/ui-shell/spec.md:5` と `PluginsPanel.vue:318` は「戻るのはコードだけで、書いた operation は残ります」(shelf.ts の doc は「コードと取り込み元だけ」に直してある)。
  守っているのは `test/src/client-core/user-plugin/shelf.spec.ts` の 1 件だけで、spec のシナリオに対応しない
- 確かさ: 確かめた
- 放置した場合: archive した後の spec から、前の点検で見つかった問題 (戻した後の作り直しが「変わっていません」で止まる) を防ぐ要件が読めない。
  直し方は、「GitHub から作り直す」の要件に「前の版に戻した後に作り直すと、戻した版の木の sha と比べる」シナリオを足すこと

### 本物の GitHub の振る舞いを確かめるタスクが、確かめられる時期より後ろに置かれている

- 根拠: tasks 4.5 と backlog は「`482f/nomie-plugins` ができてから」とする。確かめる 3 点 (`git/trees/<commit の sha>` の応答の `sha` が根の木の sha か、`commits/claude-duet%2Fy` が `/` を含むブランチに解決されるか、`/tree/` の URL を短い ref から解決すること) は、
  プラグインの形のリポジトリが無くても、`/` を含むブランチを持つ既存の公開リポジトリで確かめられる。design Decision 3 の「GitHub の画面もこの順に解決する」には根拠が書かれていない
- 確かさ: 未確認であることは確かめた。振る舞いが違うかは推測 (根の `sha` が commit の sha なら、根の写しは毎回作り直すだけで害は小さい。`%2F` が通らなければ、`/` を含む ref の指定がすべて断られる)
- 放置した場合: このユーザーのブランチは `claude-duet/...` なので、`482f/nomie-plugins` を作って最初に使うときに、初めて失敗が分かる

### 作らずに終えたときに再読み込みの案内を出さないことを、テストが見ていない

- 根拠: `PluginsPanel.vue` の `act` は `Untouched` を返せば `changed` を立てない (直っている)。
  ただし `test/src/client-web/shell/PluginsPanel.dom.spec.ts` の GitHub のテストは、先に 1 回作ってから「変わっていません」を確かめるので、`changed` は最初の取り込みで既に立っており、`.reload-notice` も見ていない
- 確かさ: 確かめた
- 放置した場合: 作らずに終える経路で `changed` を立てる変更が入っても落ちない。影響は小さい

## ユーザーが判断すべきなのに、design に載っていない点

- 無い (「GitHub から作り直す」が作らないことがある点は、前の点検の後に「ユーザーが判断する点」の 7 に載った)

## 確かめられなかったこと

- api.github.com と GitHub の画面の実際の振る舞い (上の 4 つ目の指摘の 3 点)。この点検では外の通信をしていない
- `pnpm run check` と変更したテストは走らせていない (指示により。tasks 5.1 の「フォルダの後にも通した」は確かめていない)。確かめに走らせたのは `/tmp/critic/rt.ts` (指定の読みと表示の往復) だけ
