# Review

## 結論

ユーザーの判断が要る。design の冒頭は「ユーザーがこの設計を了承した」と書くが、その記録の後に、戻せない形式 (目印の `fileCheck`、導出の用途の文字列、ワークスペースのフォルダごとの `opened`) と新しい判断点 14 が足されていて、ユーザーはそれらを見ていない。また、保管庫を読めない起動で守れなくなる範囲が「その起動の間」ではなく後まで残ることと、パスワードの change の起動の引数と「保管庫の鍵を作り直す」が複数のウィンドウの形で決まっていないことは、実装の前に design で直す必要がある。

## 指摘

### ユーザーの了承の記録の後に、戻せない判断と新しい判断点が足された

- 根拠: `design.md:5` は「2026-12-25 にユーザーが、PC に位置を残さない形に直したこの設計を了承し」と書く。この行を足した commit は `f2b90b9` (06:33)。その後の `f4881fa` (06:46、6 回目の点検への対応) が、次のものを足した (`git show f4881fa -- design.md`)。
  - 目印の欄 `fileCheck` (`design.md:13-14`)。目印は 1 の [戻せない]
  - 端末の秘密から作る値の用途の文字列 3 つ (`design.md:316-319`。[戻せない] と書いてある)
  - ワークスペースのフォルダごとの `opened` と、データのフォルダの `opened` にフォルダの ID ごとの回数を持つこと (`design.md:141-142`)。`opened` の形は 1 の [戻せない] (`design.md:136`)
  - ユーザーが判断する点 14 (保管庫を読めないとき。`design.md:176-179`) と、12 の「見つけられないもの」への 1 項目 (`design.md:150`)
  - 前の終了を待つ画面と「強制終了」(`design.md:92-93`)、すべてのウィンドウを incognito で開くこと (`design.md:164-165`)
  `f2b90b9` の版には 14 が無い (`git show f2b90b9:…/design.md | grep -c '^14\.'` は 0)
- 確かさ: 確かめた
- 放置した場合: 冒頭の 1 行のまま進めると、ユーザーが見ていない戻せない形式と判断点 14 が「了承済み」として実装される。了承の後に変わった項目を示して、確かめ直す必要がある

### 保管庫を読めない起動のあとは、その起動で配った分が、後で戻した写しから守られない。画面の文言はその起動の間だけと読める

- 根拠: 回数の比べ方は「フォルダの回数が表の回数以上 (または表に回数が無い) なら振り直さない」(`specs/tauri-data-folder/spec.md:129`)。保管庫を読めない起動では、表のキーを作れず比べない (`design.md:150`、`:178`、spec `:145`)。
  次の順を design の文どおりにたどる: 普通に開いて閉じる (フォルダの回数 5、表 5) → 閉じた状態のフォルダを写す (回数 5) → 保管庫を読めない起動で開いて投稿し、配る (表は 5 のまま。フォルダの回数を増やすかは書かれていないが、どちらでも結果は同じ) → 写しを同じ場所に戻す → 保管庫が直った起動で開く。フォルダの回数 5 ≧ 表の 5 なので振り直さず、端末の印も同じなので振り直さない。保管庫を読めなかった起動で配った operation と同じ actorId・`seq` で書き続ける。
  画面に出す文は「この起動では、バックアップから戻したフォルダを見つけられません」(`design.md:178`) で、その後の起動でも見つけられなくなることは書かれていない。
  「端末の鍵ごと失った後に戻した写し」(`design.md:151`) も、表に行が無いので同じく見つけない
- 確かさ: 抜けることは design と spec の文で確かめた。起きる頻度は推測
- 放置した場合: `seq` の重なりは戻せない (`design.md:137`)。ユーザーは 14 を「その起動の間だけの弱さ」と読んで受け入れることになる
- 直し方 (根拠から自明な範囲): 保管庫を読めない起動と、表に行が無いのにフォルダの回数が 0 より大きいときは、すべてのワークスペースのフォルダの ID を `reassign-pending` に書く (別の PC では端末の印が違うので、どのみち振り直す)

### パスワードの change の起動の引数と「保管庫の鍵を作り直す」が、本体のウィンドウを分けた形でどう動くかが決まっていない

- 根拠: パスワードの change (`/mnt/project-files/nomie-patches/os-secret-store-change/design.md`) は、本体の Worker を作るページが `secret_get_or_create` を呼び、鍵を最初のメッセージで本体に渡す (`:93-96`)。「保管庫の鍵を作り直す」は、画面が `secret_reset` を呼んでからページを読み込み直し、本体は新しい起動の引数で用意し直す (`:101`、`:139-140`)。tasks を見ると実装済み (`tasks.md:25-27` が [x])。
  この design では、本体の Worker を作るのは本体のウィンドウのページで (`design.md:272`)、画面のページの読み直しは「通り道が閉じた + 新しい通り道」として扱われ、本体は残る (`design.md:288`)。そのため、画面で作り直してページを読み込み直しても、本体は前の起動の引数 (「使えない」か前の鍵) のままになる。
  権限も合わない: 本体のウィンドウに許すのは DB のコマンドと中継、画面のウィンドウに許すのは中継・`window_open_ui`・データのフォルダの画面のコマンドだけ (`design.md:309`)。本体のページが呼ぶ `secret_get_or_create` と `device_mark`、画面が呼ぶ `secret_reset` は、どちらの capability にも無い。
  `design.md:126-133` (11) は、起動の引数を「この change も使う」とだけ書く
- 確かさ: 両方の design の文で確かめた
- 放置した場合: 実装者が、どのページが鍵を決めるか、作り直しの後に本体をどう用意し直すか (本体の世代を終えるか、開いているほかのデータのフォルダの本体をどうするか) を、その場で決めることになる (CLAUDE.md の「design に書いていない判断」)。決めずに写すと、作り直しのボタンを押しても、アプリを起動し直すまで直らない

### 目印のドラッグを Rust で受けると、Windows で画面への HTML5 のドラッグ (添付の D&D) が使えなくなる

- 根拠: design は、目印のドラッグを Tauri のウィンドウの event (`WindowEvent::DragDrop`) で受ける (`design.md:167`)。これは Tauri の drag drop handler を有効にすることで、Tauri の文書は「Windows で HTML5 の drag and drop を使うには、この handler を切る必要がある (WebView2 の drag drop handler を置き換えるため)」と書く (`~/.cargo/registry/src/*/tauri-2.13.1/src/webview/mod.rs:1148-1150`)。
  一方、添付の画面 (D&D) は次の change で作る予定で (`openspec/changes/builtin-file/design.md:71`)、backlog は「Tauri の画面も webview なので、D&D は HTML5 の D&D で受ければ File で扱える見込み (Tauri のウィンドウの設定による。未確認)」と書く (`document/backlog.md:536-537`)。builtin-file はブラウザの File (名前・種類・更新日時) を前提にしている (`builtin-file/design.md:20-25`)。
  また、ドラッグは、ファイルの選択のダイアログの履歴を止められなかったときの開き方 (`design.md:162-163`) と、目印を失ったフォルダを開く道 (`design.md:27`) を兼ねている
- 確かさ: Tauri の振る舞いは文書のコメントで確かめた (Windows で実際に試していない)。添付の画面が HTML5 の D&D で作られるかは推測 (backlog の見込み)
- 放置した場合: 添付の change で handler を切ると、目印のドラッグで開く道が無くなり、ダイアログの履歴が止まらない場合 (tasks 0.4) に、目印を失ったフォルダを開く手段が残らない。逆に handler を残すと、添付の D&D は Windows で File として受けられない

### 戻せない形式とフォルダの中の置き方が、spec と design の間で食い違い、開く手順の順も欠けている

- 根拠:
  - spec の目印の要件は欄を `nomie`・`version`・`id`・`name`・`keyCheck`・`devices`・`recovery` と並べ、`fileCheck` を含まない。同じ要件が「知らない欄のある目印は開かない」とする (`specs/tauri-data-folder/spec.md:22-23`)。次の要件は `fileCheck` を前提にする (`:39-40`)。spec のとおりに書くと、`fileCheck` のある目印を開かない
  - `fileCheck` は「ほかの欄を決まった順に並べた JSON」の HMAC (`design.md:14`) で、`devices` の項目の順、数・文字列の書き方 (`name` は日本語を含む) が決まっていない。今の Cargo.lock の serde_json は `preserve_order` が無い (依存に `indexmap` が無い) が、ほかの crate がこの feature を入れると、`serde_json::Map` の順が変わる。固定のファイルのテスト (tasks 1.3) が `devices` を 2 つ以上と ASCII でない `name` を持たなければ、この変化を落とさない
  - ワークスペースのフォルダごとの `opened` (`design.md:141`) は、Decision 1 の置き方の図 (`design.md:228-240`) と spec の置き方 (`spec.md:5-6`) に無い。`folder_delete_if_empty` が消すのは DB の組の残りだけ (`design.md:264-265`) なので、外したワークスペースのフォルダに `opened` が残り、次の用意で「残り」として消そうとしては消えない (端末の層は DB の無いフォルダを `leftover` として消しに行く: `client-core/src/terminal.ts:250-253`、`:293-305`)。誰がいつ `<フォルダの ID>/opened` を作るか (新しいワークスペースを登録したとき、その値) も書かれていない
  - 開く手順 (`design.md:244-245`) は「目印を読む → 版 → ロック → …」で、目印と写しを直すこと、開いた回数を比べて書くこと、`reassign-pending` を書くことの位置が無い。目印はロックの前に読むので、ロックの前に直すと、別のプロセスの書き換えの途中の 2 つを見て上書きしうる
- 確かさ: 文の食い違いと `folder_delete_if_empty` の範囲、Cargo.lock は確かめた。`preserve_order` が将来入るかは推測
- 放置した場合: 目印と `opened` の形は戻せないので、spec と design のどちらかに合わせて作った後では直せない。正規の形が変わると、両方とも `fileCheck` が合わず「開かない」になる (`design.md:26`)
- 直し方 (根拠から自明な範囲): spec の欄に `fileCheck` を足し、正規の形 (欄と `devices` の順、文字列の書き方) を design に書く。開く手順に、直すことと回数をロックの後に置く

### 端末の印にフォルダの場所を含めると、開いた回数と同じことを 2 つの仕組みで守り、場所の側だけがリムーバブルディスクの主な使い方で振り直しを足す

- 根拠: 印に場所を含める理由は「同じ PC でデータのフォルダを写して両方を開く場面を見分ける」(`design.md:115`、device-mark の spec の差分のシナリオ「同じ PC でデータのフォルダを写す」)。同じ場面は、開いた回数でも見つかる (`design.md:153`「元と写しを交互に開くと、開くたびにどちらかが振り直す」。同じプロセスで 2 つ開いても、後の方の回数が表より小さくなる)。
  場所を含めた代償は、ドライブの文字が変わるたびの振り直し (`design.md:117`)。Windows の正規化した場所は `GetFinalPathNameByHandle` / `canonicalize` で、ドライブの文字を含む (`design.md:75`)。
  9 は「戻せる: 変えると 1 回 actorId を振り直すだけ」と書く (`design.md:113`) が、振り直しで増えた actor は、配った operation とともにすべての端末のログと summary に残る (summary は (`plugin`, `actor`) ごと: `document/architecture.md:296-297`)
- 確かさ: 2 つの仕組みが同じ場面を見つけることは design の文で確かめた。USB メモリでドライブの文字がどれほど変わるかは推測
- 放置した場合: 1 つの不変条件 (写しが同じ actorId で書かない) を 2 か所で守り、片方を変えるときにもう片方を見落としうる (CLAUDE.md の「1 つの判断は 1 箇所に閉じる」)。ユーザーの想定するリムーバブルディスクで、同じ PC でも actor が増える

### 本体のウィンドウのページをどのビルドから読むかが決まっておらず、client-tauri-base の Decision 1 を変えることが載っていない

- 根拠: Decision 3 は本体のウィンドウが `host.html` (client-tauri のビルド) を読むとし (`design.md:272`)、Impact は `client-tauri/src/` に新しいページを置く (`proposal.md` の Impact)。今の `tauri.conf.json` の `frontendDist` は `../../client-web/dist` の 1 つで、client-tauri は JS のコードを持たない (`openspec/changes/client-tauri-base/design.md` の Decision 1)。
  画面の側は `client-web/src/terminal.ts` が Tauri 版の通り道を選ぶ (`design.md:284`) ので、Tauri だけの処理が client-web と client-tauri の 2 か所に分かれる。eslint と `tsconfig.host.json` を広げる先 (`design.md:274-275`) も、どちらのパッケージのファイルかで変わる
- 確かさ: 確かめた
- 放置した場合: 実装の最初に、ビルドの組み立て (どの dist を Tauri が読むか、client-tauri が client-web の module を import するか) を design に無いまま決めることになる

### 「位置を残さない」を守る確かめが 1 回の手の確かめだけで、続けて守る仕組みが無いことが書かれていない。Android は incognito に対応しない

- 根拠: 13 の確かめは tasks 3.1b・4.1・4.2 の grep で、どれも手で回す (Decision 7 は自分の側について「走らせ忘れても気づかない」と書く: `design.md:311-312`。13 には同じ断り書きが無い)。
  spec は「すべてのウィンドウを incognito で開く」とする (`specs/tauri-data-folder/spec.md:155`) が、Tauri の `incognito` は Android で使えない (`tauri-2.13.1/src/webview/mod.rs:1167-1176` の「Android: Unsupported」)
- 確かさ: 確かめた
- 放置した場合: 後の change で場所を JS・ログ・ファイルに出す経路を足しても気づかない (CLAUDE.md の「書いただけの規約」)。Android でこの要件のテストを書けない

### 細かい食い違い

- 根拠:
  - 「強制終了」(`design.md:92-93`、tasks 1.8e) が、プロセスを終えることか、そのデータのフォルダの本体の世代を終えることかが書かれていない。5 ではすべてのデータのフォルダが 1 つのプロセスにある (`design.md:72-73`) ので、プロセスを終えると、ほかのフォルダの途中のトランザクションも取り消される
  - `design.md:258` の「500 回続けて呼ぶと 212〜479 回入れ替わった。3 回走らせた」のうち、記録があるのは 212 (`/root/proto/out-linux/proto.log:1`) と 447 (`/root/proto/out-linux-long/proto.log:1`) の 2 回で、479 の記録は見つからない
- 確かさ: 確かめた
- 放置した場合: 前者は実装者がその場で決める。後者は結論 (待ってから送る) を変えない

## ユーザーが判断すべきなのに、design に載っていない点

- 了承の記録 (`design.md:5`) の後に足された戻せない形式 (`fileCheck`、用途の文字列、ワークスペースのフォルダごとの `opened`) と判断点 14 を、了承に含めてよいか (1 つ目の指摘)
- 保管庫を読めない起動と、表に行が無いときに、振り直す側に倒すか (actor が増える)、戻した写しを後まで見つけられないことを受け入れるか (2 つ目の指摘)
- 目印のドラッグで開くことと、Windows で画面に HTML5 の D&D でファイルを落とすこと (添付) のどちらを取るか (4 つ目の指摘)
- 端末の印にフォルダの場所を含めるか (ドライブの文字が変わるたびの振り直しと、増えた actor が残ること。6 つ目の指摘)

## 確かめられなかったこと

- Windows・Android での振る舞い (tasks 0 の項目すべて)。試作 `multiwin` と `sqlcipher-check` は動かさず、記録とコードを読んだだけ。`/root/proto/win-build.log` と `win-run.log` に Windows で試作をビルドしようとした跡がある (コンパイルの誤りと exit 1) が、結果は無い
- Tauri の NSIS のテンプレートの関連付けの書き方と、単一インスタンスのプラグインの引数の渡し方 (tauri-bundler と tauri-plugin-single-instance のソースが手元の registry に無い)
- WebView2 の InPrivate で、複数のウィンドウと Tauri の IPC・Channel が普通どおり動くか
- 確かめたこと (指摘にしなかったもの):
  - Tauri の drag drop の event は、JS の側に受け取り手が無ければ eval しない (`tauri-2.13.1/src/event/listener.rs:313-345`)。そのため `core:event` の listen を許さなければ、落とした場所は JS に渡らない (ただし Rust の中の `Scopes` に場所が足される: `manager/window.rs:239-247`。メモリの中だけ)
  - Channel のメッセージは番号で並べ直して届き (`ipc/channel.rs:137`、`:284-330`)、大きなデータの取り出しのコマンドは ACL の検査から外れている (`webview/mod.rs:2234`)
  - wry の Android の Activity は `onPause` で `WebView.onPause()` だけを呼び、`pauseTimers()` は呼ばない (`wry-0.58.2/src/android/kotlin/WryActivity.kt:153-158`)
  - Android のマニフェストは `allowBackup="false"` で、アプリの中のデータのフォルダと開いた回数の表が一緒に Google のバックアップから戻る経路は無い (`client-tauri/src-tauri/gen/android/app/src/main/AndroidManifest.xml:10-12`)
  - client-web は localStorage・IndexedDB を使っていない (grep)。すべてのウィンドウを incognito にしても、画面の設定が消えることは無い
- パスワードの change は `/mnt/project-files/nomie-patches/os-secret-store-change/` の 2026-12-25 06:08 の写しを読んだ。最新かどうかは分からない
