# Review

## 結論

直してから進める。前回の指摘 (design と spec の食い違い、素の link が RouterLink の処理を奪うこと、守る仕組みの無い前提、`mountShell`、判断する点の 3 の前提、書き込みの列と終了の順) は design に入っている。
ただ、まだ 3 つの点が直っていない。

- ウィンドウとフォルダの結び付きを、`data_folder.rs` の今の表と新しい `SessionTable` の 2 か所に持つ。2 つをそろえる呼び出しの場所が design の中でそろっておらず、tasks とも食い違う。
- Ctrl+Q の「nomie を終える」は、すべての画面のウィンドウを閉じる。そのとき、隠れたタブも含めて保存していない編集があっても、確かめない。この扱いが決まっていない。
- `location`・`history` を禁じる lint の形 (`no-restricted-globals`) は、`window.location` を落とさない。

## 指摘

### 結び付きを 2 か所で持つのに、そろえる呼び出しの場所が design の中でそろわない。tasks とも食い違う (Decision 6・9)

- 根拠:
  - 今の `data_folder.rs` は、ウィンドウとフォルダの結び付きを `Inner.window_slot`・`Inner.chosen`・`Slot.ui` で持つ (`client-tauri/src-tauri/src/data_folder.rs:63-75`)。本体が終わったとき、画面のウィンドウを `chosen` に戻して待たせるのも、この表が行う (`on_window_destroyed` の本体の枝)。
    design は、これとは別に、`SessionTable` に「各ウィンドウがそのフォルダに今も結び付いているか」と「本体が無くなったか」を持つ (design.md の Decision 6「プロセスの中の表」)。
  - 2 つをそろえる呼び出しの場所は、design の中で次のように違う。
    - Decision 9 は、`data_folder.rs` に足す呼び出しを「フォルダを開く所と `on_window_destroyed`」だけとしている (design.md:175)。
    - Decision 6 は、ほかに `folder_choose`・`folder_choose_path` (離れる)、`window_open_ui` と開いているフォルダへの 2 回目の起動 (足すウィンドウ)、本体が無くなったこと (`host_closed`・`end_all_hosts`・`folder_force_end`。どれも `Slot` を消すか壊す)、Ctrl+Q、`RunEvent::ExitRequested` を前提にしている。
      足すウィンドウは `create_ui_window(app, Some(slot), …)` の中で `window_slot` に入る (data_folder.rs の `create_ui_window`・`window_open_ui`・`on_second_instance`)。ここで `SessionTable` にも結び付けないと、Decision 6 の「保存を受けるのは、そのフォルダに結び付いたウィンドウのラベルからだけ」によって、そのウィンドウの保存はすべて断られる。
  - tasks.md:22 (3.1) は「閉じる・選ぶ画面に戻る・別のフォルダに移るで外す」としている。Decision 6 (design.md:131) は「画面の側だけで選ぶ画面に戻っても、Rust は見ないので変えない」としている。「選ぶ画面に戻る」は画面の側だけの遷移で、Rust を呼ばない (`client-web/src/tauri/DataFolderRoot.vue` の `backToChoose`)。
  - 守る仕組みとして挙がっているのは、`AppHandle` を持たない `SessionTable` の判定の cargo test だけ。`data_folder.rs` の呼び出しの場所が足りないことは、どのテストも落とさない。Linux の台本 (手で回す) が見るのは、閉じて開き直す・2 つのウィンドウ・Ctrl+Q で、Ctrl+N で足したウィンドウを戻すことは挙がっていない (tasks 4.2)。
- 確かさ: 表の作りと design・tasks の記述は確かめた。足りない呼び出しが実装で起きるかは推測
- 放置した場合: Ctrl+N で足したウィンドウのタブが、Ctrl+Q の後に黙って戻らない。または、本体が終わった後にウィンドウを閉じても表が捨てられない。こうした食い違いは、どれもテストで出ない。
  `SessionTable` の結び付きを、`Inner` を変える関数の中でだけ動かす (または `Inner` から求める) か、どの場所で呼ぶかを design に一覧にして、spec のシナリオに足すウィンドウの場合を加える必要がある

### Ctrl+Q の「nomie を終える」が、保存していない編集を確かめずに捨てうる (Decision 6、ユーザーが判断する点の 4)

- 根拠:
  - message-note の spec の「未保存で離れる」(`openspec/specs/message-note/spec.md:135-137`) は、「別の画面に移るかページを閉じようとしたら、確かめ SHALL る」としている。今の確かめは、route の guard (`window.confirm`) と `beforeunload` (`client-web/src/ui/note/NoteView.vue:73-83`)。
  - Ctrl+Q は、すべてのフォルダのウィンドウを Rust から閉じる (design.md の Decision 6)。タブを閉じるときは guard を走らせる (Decision 3) が、Ctrl+Q で guard を走らせるか、`beforeunload` に頼るか、確かめずに閉じるかは書かれていない。
  - Rust から閉じたウィンドウ (`destroy`・`close`) で、各 webview (WebKitGTK・WebView2) が `beforeunload` の確かめを出すかは、確かめられていない。
  - タブは URL だけを残し、未保存の入力は残さない (Non-Goals)。隠れたタブ、ほかのウィンドウのタブで編集の途中でも、見えないまま失う
- 確かさ: design に書かれていないことは確かめた。`beforeunload` が出るかどうかは確かめていない
- 放置した場合: 押し間違えやすい Ctrl+Q 1 回で、見えていないタブの編集が失われる。message-note の spec の要件に反するが、テストも台本も見ていない。
  Ctrl+Q の前に未保存のタブを確かめるか、捨てることを受け入れて message-note の spec に例外として書くか、を決める必要がある (ユーザーが判断する点の 4 に載せる)

### `no-restricted-globals` は `window.location` を落とさない。守る範囲には、もう `window.location` がある (Decision 4、tasks 2.5)

- 根拠:
  - design.md の Decision 4 は「`location`・`history` を画面が読み書きしない…eslint の `no-restricted-globals` で `client-web/src/ui`・`src/shell` (タブの外枠を除く) に禁じる」としている。`no-restricted-globals` が見るのは、大域の変数を名前で参照することだけ。`window.location.hash`・`globalThis.history` のような、メンバーとしての参照は落とさない。
  - 範囲に入る `client-web/src/shell/ShellRoot.vue:74` が、すでに `window.location.reload()` を使っている (ページ全体の読み直しで、正しい使い方)。今の `eslint.config.ts` には、`location`・`history` に関わる規則が無い (`no-restricted-properties` は `operateAs` だけ。eslint.config.ts:298)
- 確かさ: 確かめた
- 放置した場合: 画面が `window.location.hash` を読んでも lint は通る。Tauri 版 (メモリの履歴) でだけ位置を取り違えるので、気付きにくい。
  `no-restricted-properties` (`window`・`globalThis` の `location`・`history`) も足し、`ShellRoot.vue` の読み直しは除く場所として名前を挙げる

### spec の戻すきっかけ「本体につながる」と、design の「フォルダに結び付く (`attach`)」が違う (spec「次の起動にタブを戻す」、Decision 6)

- 根拠:
  - specs/ui-tabs/spec.md の要件は「フォルダに結び付いたウィンドウが無いところに、最初の画面のウィンドウが本体につながると、残したウィンドウとタブを戻す」としている。Android のシナリオも「画面のウィンドウが本体につながる」。
  - design.md の Decision 6 は「画面のウィンドウがフォルダに結び付くとき (今は PC も Android も `folder_open`・`folder_create` の `attach`)」としている。ユーザーが判断する点の 3 も「フォルダに最初の画面のウィンドウが結び付くとき」と書く。
  - PC では、`attach` は本体のウィンドウを作る前に起きる (data_folder.rs の `attach`)。「本体につながる」に当たる `relay_connect_ui` は、ページを読み直すたびに来る。Android は今、Rust の中継を使わない (`connectLocalTerminal`)。
  - そのため、Android のシナリオ「本体が画面より先に開いている」に当たる経路は、この change の中に無い。`SessionTable` の単体のテストでしか試せない
- 確かさ: 確かめた
- 放置した場合: spec のシナリオごとに cargo test を書くと、試す出来事が実装と違うものになる (つなぐ・読み直す)。spec の文言を design に合わせ、Android のシナリオは「単体のテストだけ」と書く

### 待たずに送る保存が、読み直し・閉じる直前に Rust まで届く前提が確かめられていない (Decision 6)

- 根拠:
  - design.md の Decision 6 は「待たずに送るので、読み直し (F5) と閉じる直前の移動も、送った分は残る」としている。spec の「読み直す」は、これに乗っている。
  - Tauri の `invoke` は、PC では独自の scheme への要求として送られる。ページを離れるときに、送り出したばかりの要求を webview が取り消すか、Rust の手前まで届くかは、webview ごとに確かめていない。
  - ウィンドウを閉じるときは、`on_window_destroyed` が結び付きを外した後に保存が届けば、「結び付いていないウィンドウからの保存」として断られる
- 確かさ: 推測 (コードの読みと、実行はしていない)
- 放置した場合: 移動の直後に読み直す・閉じると、移動の前のタブが戻ることがある。影響は 1 回分の移動に限られる。確かめる対象に挙げる (tasks 4.2・4.4)

### 小さい点

- 使われなくなったファイルを消すことが無い。`ui-sessions/` のファイルを消すのは、読んで解けなかったときだけ (design.md の Decision 6)。消したデータのフォルダの分と、端末の秘密が作り直されて名前が変わった分 (`secret_store.rs` の `reset_in` は、項目を置き換えられないとき保管庫ごと消す。`WRAP_SECRET` も消える) は、二度と読まれず、残り続ける。開いた回数の表と同じ種類と書いてあるが、こちらは暗号化した URL の並びを持つ
- spec の「新しいタブで開く」は「PC の Tauri 版は」としている。design の Decision 5 は、Android でも同じ口が働くとしている
- tasks の番号が 3.5、3.4 の順に並んでいる

## ユーザーが判断すべきなのに、design に載っていない点

- Ctrl+Q で終えるとき、保存していない編集 (隠れたタブ・ほかのウィンドウの分も) を確かめるか、捨てるか (上の指摘)。判断する点の 4 で Ctrl+Q を勧めているので、そこに載せる

## 確かめられなかったこと

- WebView2 と Android の WebView で、`visibility: hidden`・`inert` で重ねたタブの寸法と、スクロールの容器の位置が保たれること (Linux の WebKitGTK の結果も、今回は走らせ直していない)
- Rust から閉じた画面のウィンドウ (`destroy`・`close`) で、`beforeunload` の確かめが出るか
- ページを読み直す・閉じる直前に待たずに送った `invoke` が、Rust に届くか (WebKitGTK・WebView2・Android)
- Android で、`onBackButtonPress` の付け外しで既定の動きに戻ることと、sessionStorage に書いた channel の id で前のページの listener を外せること。
  Tauri 2.13.1 の `AppPlugin.kt`・`Plugin.kt` を読んだ限りでは、listener がある間は `canGoBack` を見ずにイベントだけを送り、`removeListener` は channel の id で 1 つを外す
- QuickJS の作りが、Android の画面のウィンドウをどう本体につなぐか (まだ書かれていない)
- OS のシャットダウンやログオフで、画面のウィンドウが 1 つずつ `Destroyed` になるか
- 描いたままのタブを 5〜10 枚にしたときの、Android での投稿・同期・起動の遅れ (tasks 0.1)
