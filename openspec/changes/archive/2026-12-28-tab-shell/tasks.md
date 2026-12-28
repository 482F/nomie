# Tasks

## 0. 先に確かめる (Android のエミュレーター。WSL。ユーザーに鍵の設置と Tailscale の承認を頼む)

- [x] 0.1 試作のブランチに戻るキー (`onBackButtonPress`、capability の `core:app:allow-register-listener`・`allow-remove-listener`) を足してから、タブを 5〜10 枚開いたときの投稿と同期の遅れと、戻したタブがすべて描かれるまでの時間を測り、`onBackButtonPress` の付け外しで既定の動きに戻ること、読み直しの前の listener を外せることを確かめる。結果で Decision 4・7 を確定する

## 1. 汎用の部品 (vueutil)

- [x] 1.1 `UiTabBar` (選ぶ・閉じる・足す・左右の矢印キー)、story、ブラウザのテスト、VRT の基準 (試作で作った 99578d8)

## 2. 画面の中のタブ (client-web)

- [x] 2.1 `createTabHistory` (メモリの履歴を包み、今の位置の番号を読める) と `provideTabRouter`
- [x] 2.2 タブの一覧・名前・足す・選ぶ・閉じる (閉じる前の guard)・新しいタブで開く (Shift・Alt も)・素の `#/` の link をタブの中で移す・重ねて隠す・タブごとのスクロールの容器 (試作から、sessionStorage とアプリの router への写しを外す)
- [x] 2.3 外枠の `tabbed` を Tauri の入口だけが渡し、Tauri 版はアプリに router を入れない (試作の `?tabs` を消す)
- [x] 2.4 DOM のテスト: spec の「画面の中のタブ」「新しいタブで開く」のシナリオ。`mountShell` はタブの外枠のときアプリに router を入れない
- [x] 2.5 eslint: `client-web/src/ui`・`src/shell` (タブの外枠と `shell/reload.ts` を除く) で `location`・`history` を `no-restricted-globals` と `no-restricted-properties` で禁じる。architecture.md に「画面はページに 1 つを前提にしない」を書く
      (eslint は済み。architecture.md は 5.1 で書く)

## 3. 次の起動に残す

- [ ] 3.1 Rust: `data_folder.rs` の結び付きの欄を private にし、変える所を `bind_ui`・`park_ui`・`unbind_ui` に寄せる (design の Decision 6 の一覧)
      (未。今は結び付きを変える呼び元ごとに `ui_session` の bind・park・leave を呼んでいる。呼び忘れは型では防げていない)
- [x] 3.2 Rust: `ui_session.rs` (`SessionTable`: 場所で引く・3 つの関数から知らされる・保存の鍵、AppHandle を持たない判定)、ファイルごとの読み書きの列、`ui_session_save`・`ui_session_load`、
      結び付くときの戻すきっかけと PC のウィンドウの作り直し、`secret_reset` で `ui-sessions/` を消す。spec のシナリオごとの cargo test
- [x] 3.3 build.rs のコマンドの一覧と capability (ui・mobile)
- [ ] 3.4 ページ: 外枠を描く前に読む (token を受ける)、形の検査、token と seq を付けて待たずに送る。単体のテスト
      (形の検査と読む・書くは DOM のテストで確かめた。`tauri/tab-session.ts` の invoke の部分の単体のテストは未。token と seq の扱いは cargo test)
- [x] 3.5 PC: 終了の始めに呼ぶ口 `begin_quit` (保存を止める・各ページに確かめを頼む・やめたら戻す) をトレイの「終了」から呼ぶ (トレイの作業と合わせる)、終える前とフォルダを閉じる前に書き込みの列を待つ
- [x] 3.6 Android の戻るキー (`onBackButtonPress` の付け外し、channel の id を sessionStorage に書き、読み直した後に外す)

## 4. 確かめる

- [x] 4.1 `pnpm run check`、cargo test、mutator (client-core を変えないので、client-web の変更は対象外。変えたら走らせる)
- [ ] 4.2 Linux の Tauri の台本: `two.mjs` などの `location.hash` で移る所をタブの操作に替える。`tabs.mjs` に、トレイの「終了」で終えて開き直す (Ctrl+N で足したウィンドウ・隠したウィンドウを含む)、移動の直後に読み直す・閉じる、閉じて開き直す・2 つのウィンドウ・片方を閉じてから終えるを足す
      (済み: two.mjs・full.mjs をタブに合わせた。tabs.mjs に、閉じて開き直すとウィンドウ 2 つとタブが戻る・残したファイルに平文が出ない・タブを替えた直後に読み直すを足した。
      済み (トレイの作業を取り込んだ枝 `claude-duet/tab-ui-tray`): トレイの「終了」で終えて開き直す・隠れたタブの保存していない編集を見せて聞く (やめる・捨てる)。
      未: 片方のウィンドウを閉じてから終える (WebDriver で片方だけを閉じられない。cargo test で確かめた))
- [ ] 4.3 Android のエミュレーター (WSL): 戻るキー、閉じて開き直す、タブを 5 枚開いて投稿と同期の遅れを見る。スマートフォンに入れる前にユーザーに聞く
- [x] 4.4 Windows (WebView2) で、タブ・新しいタブで開く・閉じて開き直す・隠れたタブの寸法・シャットダウンでウィンドウが 1 つずつ閉じるか (Windows のネイティブ部に触るので確かめる)
      (2026-12-27 に `client-tauri/scripts/windows-check/win-tabs.mjs` で確かめた: タブ・新しいタブで開く・読み直し・新しいウィンドウ・確かめのダイアログ・プロセスを止めて開き直す・隠れたタブの寸法。
      未: トレイの「終了」(台本で押せない。Linux で確かめた)・シャットダウンでウィンドウが 1 つずつ閉じるか)

## 5. 仕上げ

- [x] 5.1 architecture.md (「画面の中のタブ」の判断と「ルーティングと URL」の hash history の項)、backlog、CLAUDE.md の構成を更新し、change を archive する
      (2026-12-28 に、ユーザーが Windows で手で試して問題が無かったので archive した。残りの 3.1・3.4・4.2 の一部・4.3 は backlog の「画面の中のタブ」)
