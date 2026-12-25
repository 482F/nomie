# Review

## 結論

直してから進める。戻せない判断 (登録の表の列と作り直し) と振り直しの前提は確かめられていて、前回の指摘 (`invoke` の失敗を黙って `unknown` に落とすこと、印が揺れる環境、backlog のパスワードの項目) は design に入っている。
ただし、「用意し直しても登録したときの actorId を使う」という既存の要件 (`workspace-handle`) と architecture.md の判断を、この change は直す対象に入れていない。Android の起動の経路も変わるのに、その分岐はどこでも確かめない。

## 指摘

### 既存の要件と確定した判断が「用意では actorId を作らない」と言っていて、この change の直す対象に入っていない

- 根拠:
  - `openspec/specs/workspace-handle/spec.md:16`「用意し直して開いた登録は、登録したときの actorId を使う」。印が違うと振り直す (この change の terminal の要件) ので、条件なしのこの文は成り立たなくなる。change の `specs/` に `workspace-handle` の差分が無い
  - `document/architecture.md:818-820`「actorId を作るのはここだけで、用意のときは開く口だけを呼ぶ」(端末の層の「登録 (`open`)」の項)。tasks 4.1 が直すのは「端末固有の情報をワークスペース DB に持たない」の節 (`architecture.md:361-377`) だけで、818-820 は残る
  - コードのコメントにも同じ文がある (`client-core/src/terminal.ts:495`「フォルダの ID と actorId を作るのはここだけ」)
- 確かさ: 確かめた (上の行を読んだ。`specs/` の差分は terminal・web-host・device-mark だけ)
- 放置した場合: archive の後、`workspace-handle` の要件と terminal の要件が食い違ったまま残る。次の change を書く人 (と点検) が「用意で actorId は変わらない」を前提にして設計しうる。直し方: `workspace-handle` の「ワークスペースを開く」を MODIFIED に足し (印が同じときに限る、と書く)、4.1 に 818-820 とコメントを入れる

### 「どの環境に `device_mark` があるか」が Rust と JavaScript の 2 か所に書かれ、外れると Android が起動しなくなる。Android を確かめるタスクが無い

- 根拠:
  - Decision 4: Rust は `device_mark` を「PC 版だけに登録する」(`#[cfg(desktop)]` の見込み)。Decision 3: ページは `isTauri()` が真で `navigator.userAgent` に `Android` が無いときだけ `invoke` し、reject は `TerminalSetupFailedError`
  - 同じ判断 (コマンドがある環境) を、Rust のビルドの条件とページの UA の文字列の一致の 2 か所に書く。CLAUDE.md「1 つの判断は 1 箇所に閉じる」「文字列の一致での結びつき…を避ける」
  - 2 つが外れたとき (UA の判定が外れる、Rust の登録の条件が変わる、WSL で進んでいる client-tauri の作業と合わせるときに登録が変わる) は、未登録のコマンドの `invoke` が reject し、アプリが起動しない。今の作りでは Android の起動にこの失敗の経路は無い
  - tasks 0.2・3.2 は Linux、3.3 は Windows だけ。Android のビルドで起動するかを見るタスクが無い。`@tauri-apps/api` を client-web に足す影響も Android では見ない
- 確かさ: 2 か所に書くことと、Android のタスクが無いことは確かめた。Android の WebView の UA に `Android` が入らないことがあるかは推測 (ふつうは入る見込み)
- 放置した場合: どちらかが変わった最初の起動で、Android 版が `TerminalSetupFailedError` で開かなくなる。実機の確認は後回しにされているので、気づくのはユーザーが APK を入れたとき

### 検出が効く唯一の経路 (Tauri の PC 版) の、ページ → Worker の名前 → 本体の受け渡しを落とす確かめがリポジトリに無い

- 根拠:
  - ブラウザでの確認 (tasks 2.3) はページの本物の経路を通る (`client-web/scripts/check-page/check-page.ts:44` が `src/terminal.ts` を import する) が、期待値は `unknown`。本体が Worker の名前を読まずに `unknown` を渡しても、ページが常に `unknown` を入れても通る
  - device-mark の「名前の往復」は module の単体のテストで、ページと本体がそれを使っているかは見ない
  - 前回の指摘を受けて足した「`invoke` の reject → `TerminalSetupFailedError`」と「結果が null → `unknown`」には、シナリオもタスクも無い (spec の要件の文だけ)
  - 変異テスト (tasks 5.2) は client-core の行だけを対象にする (`nomie/CLAUDE.md:166-168`)。`host.ts`・ページの `terminal.ts`・Rust は対象外
  - Tauri の経路を見るのは、リポジトリの外の使い捨ての台本 (`/mnt/project-files/nomie-tauri/linux-check/check.mjs` の 1 行目) と Windows の自動確認だけ。tasks 3.2 にはそう書いてあるが、「ユーザーが判断する点」には無い
- 確かさ: 確かめた
- 放置した場合: 後の変更で PC 版の印が `unknown` になっても、`pnpm run check` も browser-check も通る。検出は黙って止まる (止まる最初の起動で、PC 版のフォルダがすべて 1 回振り直す)

## ユーザーが判断すべきなのに、design に載っていない点

- 検出が効く唯一の経路 (Tauri の PC 版) が、リポジトリの中のどの確かめにも守られず、手で回す Linux の確かめと Windows の自動確認だけに頼ること (3 つ目の指摘)。tasks 3.2 にだけ書かれている
- Android 版に、この change で新しい起動の失敗の経路 (UA の判定が外れると開かない) が入ること (2 つ目の指摘)

## 確かめられなかったこと

- Tauri 2 (Cargo.lock は 2.13.1) で、capability もアプリの manifest も置かずにアプリのコマンドを呼べるか (tasks 0.2。crate の source がこの環境に無く、ビルドもしていない)
- WebKitGTK・WebView2 のプロファイルを写したときに、OPFS のデータが開けるか (tasks 0.3 は Linux だけ。Windows は 3.3 の「できれば」で、Windows の分のコマンドと `winreg` の根拠はこれに乗る)
- Android の WebView の UA と、Android で `invoke` が決着するか
- Windows の `MachineGuid` が大きな更新や修復で変わらないか
- 試作のテスト `test/src/client-core/actor-reassign.proto.spec.ts` は、`--project node` で 3 件とも通ることを確かめた (`SQL_YIELD=1` は今回は走らせていない)。テストの全体は走らせていない
- Vite 7.3.8 は、Worker の options の `name` が静的な値でなくても、`type: 'module'` が字面なら受け付ける (`vite/dist/node/chunks/config.js` の `parseWorkerOptions` → `extractWorkerTypeFromAst`)。ビルドして確かめてはいない
- client-web の画面が import できる client-core の module は eslint の許す一覧 (`eslint.config.ts:80`) で縛られていて、新しい `device-mark.ts` を足す必要がある (tasks に無いが、lint が落とすので実装で表に出る)
