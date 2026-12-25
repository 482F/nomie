## 1. 前提を実機で確かめる (戻せない識別子と署名を決める前に)

- [ ] 1.1 (後回し。backlog の「client-tauri」) 試作の APK (`/mnt/project-files/nomie-tauri/nomie-proto-arm64.apk`) をユーザーの Android の端末に入れ、一覧が出ること、ワークスペースを作って message を投稿し、アプリを終了して開き直しても残ることを確かめてもらう
      (確かめ: ユーザーの報告。用意の失敗が出るか残らなければ、この change を止めて報告する)
- [ ] 1.2 (後回し。backlog の「client-tauri」) 試作の APK で、LAN の中継サーバに `ws://` でつなぎ、PC の web 版と同期することを確かめてもらう (確かめ: ユーザーの報告)
- [x] 1.3 Windows の試作を届ける: ユーザーが決めた場所 (design の「ユーザーが判断する点」の 5) に合わせて、(a) 試作と兄弟のリポジトリの bundle を作って渡すか、(b) workflow を書き、ユーザーの了承を得て試作と一緒に pnote のブランチに push する (2026-12-25 の結果は 7.2)
      (確かめ: (a) ユーザーの PC で bundle から作業コピーが作れる、(b) Actions の run が成果物を残す)
- [x] 1.4 Windows の試作を、ユーザーが決めた場所 (design の「ユーザーが判断する点」の 5) でビルドし、一覧が出ること、起動し直しても残ること、LAN の中継サーバとつながることを確かめてもらう (2026-12-25 の結果は 7.2。LAN の IP では確かめていない)
      (確かめ: ユーザーの報告。崩れたら止めて報告する)

## 2. client-tauri のパッケージ

- [x] 2.1 `client-tauri` を pnpm workspace に足し、`@tauri-apps/cli` を devDependencies に入れる (確かめ: `pnpm install` と `pnpm run scan:deps` で `MAL-` が出ない)
- [x] 2.2 `tauri init` で `src-tauri/` を作り、識別子・`productName`・`useHttpsScheme: false`・`frontendDist`・`beforeBuildCommand`・1 つのウィンドウを設定し、`tauri-plugin-log` を外し、capability を置かず、Windows に `tauri-plugin-single-instance` を入れて 2 回目の起動で前のウィンドウを前に出す
      (確かめ: Android のビルドが通る。Windows は 5.2)
- [x] 2.3 `tauri android init` で `gen/android` を作り、release でも平文を許し、`allowBackup="false"` とデータの取り出しの規則を書く (確かめ: `pnpm tauri android build --apk --target aarch64` が通り、`aapt dump xmltree` で manifest の値を見る)
- [ ] 2.4 (後回し。nomie のリポジトリができてから。backlog の「client-tauri」) Android の署名の設定を、ユーザーが決めた鍵の置き場所 (design の「ユーザーが判断する点」の 4) で作る (確かめ: release の APK を `apksigner verify --print-certs` で見て、決めた鍵の証明書である)
- [x] 2.5 `scan:deps` を `src-tauri/Cargo.lock` にも掛ける (確かめ: `pnpm run scan:deps` の出力に Cargo.lock の結果があり、`MAL-` が出ない)
- [x] 2.6 `src-tauri/target` と `gen/android` のビルドの成果物を .gitignore に入れる (確かめ: ビルドの後の `git status` に成果物が出ない)

## 3. 固定のテスト

- [x] 3.1 test に、`tauri.conf.json` の識別子と `useHttpsScheme` と保存場所を変えるほかの設定が無いこと、`build.gradle.kts` の `applicationId`・`namespace`・`usesCleartextTraffic` (どの build type も上書きしない)、manifest の `allowBackup` とデータの取り出しの規則を確かめるテストを置く
      (確かめ: `pnpm run check` が通り、どれか 1 つを変えると落ちる)

## 4. ビルドの手順

- [x] 4.1 readme に、Android のビルド (rustup のターゲット、Android SDK・NDK の版、環境変数、nix の node での CLI の回避、署名、versionCode を下げないこと) と Windows のビルドを書く (確かめ: Claude の環境で手順のとおりに APK がビルドできる)
- [x] 4.2 CLAUDE.md の「構成」と「開発環境と検証」に client-tauri を足す (確かめ: 読み直し)

## 5. 実機での確認

- [ ] 5.1 (後回し。backlog の「client-tauri」) release の APK をユーザーの端末で確かめてもらう (spec の「Android で一覧が出る」「起動し直しても残る」「LAN の中継サーバとつながる」。試作から入れ替えるときは、鍵が違うので一度アンインストールする)
- [x] 5.2 Windows のビルドを確かめてもらう (spec の「Windows で一覧が出る」「起動するとウィンドウが 1 つ開く」「2 回目の起動」) (2026-12-25 の結果は 7.2)

## 6. ドキュメント

- [x] 6.1 architecture.md の「画面と本体を分ける」の前提と状態を更新する (Tauri の 1 つのウィンドウで確かめたこと。複数のウィンドウの前提は未確認のまま) (確かめ: 読み直し)
- [x] 6.2 backlog を更新する: 「client-tauri」に済んだことと残り (複数のウィンドウ・sqlcipher・ファイルへの保存・CSP・Gradle の依存の検査)、[4] の「Tauri 版はファイルなので起きない」を今の状態に直す (確かめ: 読み直し)

## 7. 2026-12-25 の結果 (WSL からユーザーの Windows の PC と、WSL の Android のエミュレーターで)

- [x] 7.1 1.1 と 1.2 の代わりに、Android のエミュレーター (API 36) に debug の APK (`net.f482.nomie.debug`) を入れ、一覧・作成と投稿・web 版の端末との行き来・起動し直しても残ることを確かめる
      (確かめ: `client-web/scripts/native-check.ts android`。中継サーバはテスト用にメモリだけのものを立てる)
- [x] 7.2 1.3 と 1.4 と 5.2: ユーザーの PC に WSL から作業コピーを作ってビルドし (bundle でも Actions でもない)、同じ確認と 2 回目の起動を確かめる (確かめ: `native-check.ts windows`)。
      インストーラ (NSIS) で入れ、WSL で常駐させた pinipi (`localhost:25891`) につなげる形にした。LAN の IP の中継サーバでは確かめていない
- [x] 7.3 入れ子の Worker が Tauri の webview で作れない問題を直す (design の Decision 2): tsutil の `openSqliteWasm` を blob: の入口で作るようにし (tsutil の change `sqlite-wasm-blob-entry`)、
      client-web の Worker を ES module で出力する (確かめ: tsutil の検査、`browser-check.ts` のすべての場面、7.1 と 7.2)
- [x] 7.4 `native-check.ts` と、Android のビルドの devShell (`nix develop .#android`)、エミュレーターのスクリプト (`client-tauri/scripts/android-emulator.sh`) を足し、readme の「check native apps」に書く
