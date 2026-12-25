# Tasks

## 0. 先に確かめる

- [x] 0.1 写した側が actorId を振り直したときに同期が成り立つか。確かめ方: 試作のテスト `test/src/client-core/actor-reassign.proto.spec.ts` が `test` と `test:yield` で通る (2026-12-25。design の Context)。
      実装では、このテストを terminal の spec のシナリオのテストに置き換えて消す (helper の `fileName`・`mode` は残すかを、そのとき決める)
- [x] 0.2 Tauri 2 の既定で、capability を置かずにアプリのコマンドをページから呼べるか。確かめ方: Linux のビルドで `invoke('device_mark')` が値を返す (`/mnt/project-files/nomie-tauri/linux-check` の tauri-driver)。
      呼べなければ、capability の置き方を design に足してから進める

      (2026-12-25: Tauri 2.13 の Linux のデバッグのビルドで、capability を置かずにページから `invoke('device_mark')` が `/etc/machine-id` の期待するハッシュを返し、一覧が出た (起動は止まらない)。`client-tauri-base` の Decision 7 の「IPC の命令を何も許さない」は、アプリのコマンドについては誤り)
- [x] 0.3 Tauri の PC 版のプロファイル (webview のデータのディレクトリ) を、別の場所に写して開いたときに、ワークスペースが開けるか。確かめ方: Linux のビルドで、ワークスペースを作ってからデータのディレクトリを別の HOME に写し、そこで起動して一覧に開いた項目がある。
      開けなければ、印で見つける場面が無いので、Rust のコマンド (ユーザーが判断する点の 5) を取り下げてユーザーに報告する

      (2026-12-25: Linux の WebKitGTK では `createSyncAccessHandle` が無く (前の引き継ぎの問い 1)、ワークスペースを作れないので確かめられない。Windows (WebView2) で確かめる。3.3 と一緒に頼む)
      (2026-12-25: Windows (WebView2) で、データのディレクトリを丸ごと写しに入れ替えても、ワークスペースが開いて投稿が見えた。ネイティブ対応のスレッドが確かめた)
## 1. 本体

- [x] 1.1 `internal-tables.ts`: 登録の表に `deviceMark` を足す。`internal-tables.json` を手で直す。確かめ方: `internal-tables.spec.ts` と `db-format.spec.ts`
- [x] 1.2 `terminal.ts`: `createTerminal` の `deviceMark`。用意で比べて振り直す (Decision 1)。`open` で印を書く。確かめ方: terminal の spec の「写したフォルダを別の端末で開く」「同じ端末で開き直す」「振り直しの書き換えに失敗する」が `test` と `test:yield` で通る
- [x] 1.3 test の helper (`setupTerminal`・`setupFileTerminal` の `restart`・DOM の `startHost`・`host-worker.ts`) が印を渡し、`restart` で別の印を渡せる。確かめ方: 型検査と 1.2 のテスト
- [x] 1.5 `terminal.ts` の項目の actorId の写しを消す (Decision 7)。確かめ方: 型検査
- [x] 1.4 写した側と元の両方が書き続けても 3 台目に届くことを、端末の層を通して確かめる (0.1 の試作の置き換え)。確かめ方: `setupFileTerminal` のフォルダを写して別の印で用意するテストが通る。
      端末の層の helper で写せなければ、0.1 の試作を c2c のテストとして残す

      (端末の層の helper で、ファイルの保存先から別の保存先にフォルダを写し、別の印で用意する。試作のテストと c2c の helper の足しは消した)
## 2. web 版

- [x] 2.0 `client-core/src/device-mark.ts`: Worker の名前の作り方と読み方 (読めなければ例外)。確かめ方: device-mark の「名前の往復」
- [x] 2.1 `client-web/src/terminal.ts`: 印を決めて Worker の名前で渡す (Decision 3)。`@tauri-apps/api` を依存に足し、PC 版の Tauri なら `invoke('device_mark')`、reject で `TerminalSetupFailedError`。決め方は純粋な関数にする。確かめ方: その関数の node のテスト (ブラウザ・Android・PC 版で値あり・無い・reject) と 2.3
- [x] 2.2 `client-web/src/host.ts`: Worker の名前を読み、端末の層に渡す。確かめ方: 2.3
- [x] 2.3 `scripts/check-page/` と `browser-check.ts`: device-mark の「ブラウザ版の印」。確かめ方: `node client-web/scripts/browser-check.ts`

## 3. Tauri

- [x] 3.1 `client-tauri/src-tauri`: コマンド `device_mark` (Decision 4。どの環境にも登録し、PC 版以外は無いことを返す)。Windows だけ `winreg` に依存する。確かめ方: device-mark の「Linux の端末の ID」を `cargo test` (Linux)
- [x] 3.2 Linux のビルドで device-mark の「Linux の Tauri 版で呼ぶ」と、起動が止まらないこと (Decision 3 の `invoke` の待ち)。確かめ方: tauri-driver でページから `invoke('device_mark')` を呼び、期待するハッシュと比べ、一覧が出る。
      確かめの台本はリポジトリの外 (`/mnt/project-files/nomie-tauri/linux-check`) にあり、`pnpm run check` は Tauri をビルドしないので、Tauri の経路の後の破れは、この手で回す確かめと Windows の自動確認でしか見つからない
      (Linux では、ワークスペースを開くところは OPFS が通らないので見ていない。`invoke` の結果と起動だけ)
- [x] 3.3 Windows の「Windows の端末の ID」を、Windows の自動確認に 1 件足す。できれば、WebView2 のプロファイルを別の場所に写して開けるかも見る。確かめ方: Windows で回す段になったら報告に書いて、回してもらう (ユーザーが判断する点の 4)

      (2026-12-25: Windows で `device_mark` が PowerShell で MachineGuid から求めた値と一致した。Windows で開くには、まだ pnote に無い Worker の直し (client-tauri-native・nested-worker-entry) が要り、それと組み合わせて確かめた)
## 4. 文書

- [x] 4.1 `document/architecture.md` の「端末固有の情報をワークスペース DB に持たない」に印と振り直しを書き、「ワークスペースを開く関数とハンドル」の「actorId を作るのはここだけで、用意のときは開く口だけを呼ぶ」と `terminal.ts` の同じ趣旨のコメントを直す。`document/backlog.md` の「遅延読み込みと添付ファイル」の 1 のうち複製の検出を済みにし、パスワードの置き場所 (Tauri 版の OS の資格情報の保管庫、ブラウザ版の暗号化) は「client-tauri」と「次に作る順」の残りに移し、前の版の端末 DB は残すと決めたことと、「同じ (actor, seq) の食い違いを同期で見つける」(ユーザーが判断する点の 7 の (d)) を「同期の改善」に書く
- [x] 4.2 `client-tauri-base` の Decision 7 が変わったこと (コマンドを足した、0.2 で分かった capability の振る舞い) を、その change (別のスレッドの作業) と合わせるときに直す旨を、引き継ぎメモに書く

## 5. 確かめる

- [x] 5.1 `pnpm run check` (4 コアでは `--maxWorkers=2`)
- [x] 5.2 変異テスト (`--since` この change の前のコミット)
