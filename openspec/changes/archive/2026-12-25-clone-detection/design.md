# Design

## ユーザーが判断する点

1〜4 は 2026-12-25 にユーザーが承認した。2 回の点検 (1 回目の写しは引き継ぎのメモ、2 回目は `review.md`) を受けて、1 の帰結を書き直し、1 の一部 (固定の値) と 7 を 2026-12-25 にユーザーが承認した。5・6 は承認の後に出てきた点。

守る不変条件: **1 つの actorId の `seq` の並びを書くログは 1 つだけ**。破れると、同じ (actor, seq) で別の operation が 2 つでき、ほかの端末は後に届いた方を記録しない
(`operation-log.ts` の `recordReceived` の `conflicts`)。今はその知らせ (`seqConflict`) がハンドルにも画面にもコンソールにも届かないので、**黙って食い違ったまま戻らない**。
破る原因は 2 つある: (i) フォルダを別の端末に写して両方で使う、(ii) 同じ端末で古い写しに戻す (アプリのデータのバックアップからの復元、VM のスナップショットへの巻き戻し)。

1. **印の得方**。Tauri の PC 版 (Windows・Linux) は OS の端末の ID のハッシュ (承認済み)。ブラウザ版と Tauri の Android 版は、承認した「乱数のファイル」の代わりに固定の値 `unknown` にしたい (2026-12-25 にユーザーが承認。理由は Decision 3。どちらでも見つけるものは同じで、後で変えても 1 回振り直すだけ)
   - 見つけられる: Tauri の PC 版の保存場所を丸ごと別の PC に写した (原因 (i) の一部)。写したプロファイルが別の PC で開けることは、tasks の 0.3 で Linux で先に確かめる
   - 見つけられない: ディスクごとの複製 (Windows は sysprep をしない複製、Linux は `/etc/machine-id` も写る)、同じ PC の別のユーザーへの写し、ブラウザのプロファイルの写し、原因 (ii) の巻き戻しのすべて。
     Android は保存場所をバックアップと機種変更の移行から外してある (change `client-tauri-base` の Decision 8) ので、写す手段が無い
   - **見つけられないときの帰結**: 今と同じく、黙って食い違ったまま戻らない。同期は summary (plugin・actor ごとの `seq` の最大値) で差分を求めるので、同じ (actor, seq) の別の operation はやりとりされず、`seqConflict` もほとんど出ない (点検で試して確かめた。`review.md` の 1 つ目)。見つけるには同期の形を変える (7)
   - Android の「写す手段が無い」は、`client-tauri-base` の Decision 8 の未確認の前提 (バックアップと移行から実際に外れるか) に乗る
   - 印の作り方を後で変えると、すべてのフォルダで 1 回だけ actorId を振り直す。データは失わない (Decision 1) ので、戻せる側に置く
2. **今のワークスペースは作り直す** (承認済み)。登録の表に列を足すと、形式の記録が違いを見つけ、今のワークスペースはすべて「登録を読めない項目 (形式の変化)」になる。外してから作り直す。
   移行を書けば避けられるが、形式の記録にはまだ移行の仕組みが無い
3. **パスワードはこの change では変えない** (承認済み)。平文のまま、登録の行に置く
4. **Windows の端末の ID を読むところは、Windows の自動確認に 1 件足して確かめる** (承認済み)。このクラウドの環境では Linux の分だけ確かめる。Windows で回す段になったら、報告に書いてから頼む
5. **Tauri の Rust にコマンドを足す**。勧める案。change `client-tauri-base` の Decision 7 (「Rust の側は Tauri の既定のまま。コマンドなし。capability を置かない (IPC の命令を何も許さない)」) を変える
   - 理由: OS の端末の ID は、webview の JavaScript からは読めない
   - Decision 7 の「capability を置かないので IPC を何も許さない」と、この change の「capability を置かなくてもアプリのコマンドは呼べる」は、どちらかが誤り。tasks の 0.2 で先に確かめ、結果を Decision 7 にも返す
   - 代償: `client-tauri-base` は別のスレッドがユーザーの WSL で仕上げていて、その変更は pnote にまだ無い。同じファイル (`Cargo.toml`・`lib.rs`) を変えるので、合わせるときに手で直す
6. **ページは本体の Worker を作る前に端末の ID を読み、Worker の名前で渡す**。勧める案 (Decision 3)。ページと本体の約束 (`host.ts` と `terminal.ts` の冒頭) に 1 つ足す
7. **見つけ損ねた写しと巻き戻しに、どこまで備えるか**。2026-12-25 にユーザーが (c) に決めた
   - (c) この change ではしない。印で見つけるのは Tauri の PC 版の、別の PC への写しだけ。ほかの写しと巻き戻しは今と同じく黙って食い違う。backlog に「同じ (actor, seq) の食い違いを同期で見つける」として載せる
     - 理由: 今の保存先で起こせるのは、Tauri の PC 版のプロファイルの写しと、VM やディスクの巻き戻しくらいで、前者は印で見つける。後者は通信の形式を変えるほどの頻度が見えない
   - (d) 同期で見つける: summary に、plugin・actor ごとの最後の operation の `id` (か、並びのハッシュ) を足し、相手と違えば両方が知らせ、actorId を振り直す。通信の形式 (コアの形式の版) を変える (戻せない)。この change が大きくなり、別の change にした方がよい
   - 採らない: 自分の actorId の、手元に無い operation を受け取ったら振り直す案 (2 回目の点検の前に勧めていた)。同じ (actor, seq) は同期でやりとりされないので、相手が自分の actorId の `seq` を先まで持つときしか効かず、
     つながる前に書いた分は見つけられない (点検で試して確かめた)。ほかの端末が偽の operation でこの端末の actorId を何度でも振り直させられる。知らせだけの案も、同じ理由でほとんど出ない

戻せる判断 (勧める案で書いてある):

- 比べて振り直すのは用意のときで、印が違えば理由を問わず振り直す (Decision 1)
- 端末の層は印を文字列で受け取り、作り方を知らない (Decision 2)
- Rust のコマンドが OS の ID を読んでハッシュにし、ページが Worker の名前で本体に渡す。Android では呼ばない (Decision 3・4)
- 同じ端末の中で actorId が重なったときの扱い (後の登録を開かない) は変えない (Decision 5)

いちばん自信の無い点: Windows の `MachineGuid` が、Windows の大きな更新や修復で変わらないか。変わっても振り直すだけで、データは失わない。

## Context

- actorId を使うのは、自分の operation を記録するときの 1 か所だけ (`operation-log.ts` の `recordLocal`。`seq` は、同じプラグインで自分の actorId の最大値から求める)。
  同期 (`operation-sync.ts`) は summary の (plugin, actor) ごとの `seq` で差分を求め、中身 (`blob/`) と pinipi の接続は actorId を使わない (pinipi の c2c は接続ごとの乱数の ID)
- 2026-12-25 に試作のテスト (このブランチの `test/src/client-core/actor-reassign.proto.spec.ts`。node:sqlite のファイルを写して、写した側だけ actorId を変える) で確かめた。`test` と `test:yield` で通る
  - 元と写しの両方が、写した後に書き続けても、3 台目の端末に全部が届き、broken も不正な operation の知らせも無い。どの端末の summary も (元の actorId, 4)・(新しい actorId, 1)
  - 元の端末を使わなくなっても (引っ越し)、元の端末がまだ配っていなかった operation が、写しから 3 台目に届く。後から元の端末が戻って書いても重ならない
  - 振り直さないと、3 台目は同じ (actor, seq) の 2 つの operation の片方を受け取れない (今の作りの確認)
- 登録の行 (`internal-tables.ts` の `registrationTableDef`) は端末固有の DB に 1 行だけある。内部の持ち主の形式が変わると、開く経路の照合が `FormatChangedError` を投げ、そのフォルダは登録を読めない項目になる (`db-format.ts`)
- web 版の本体は専用の Worker (`client-web/src/host.ts`) で動き、Tauri の API (`invoke`) はページの側でしか使えない
- Tauri の PC 版と Android 版は client-web のビルドを読む。どの環境で動いているかはページが `@tauri-apps/api/core` の `isTauri()` で知る

## Goals / Non-Goals

Goals:

- 写したフォルダを使い始めた端末が、元の端末と同じ actorId で operation を書かない (印で見つけられる写し方について)
- 誤って見つけても (振り直しても) データを失わない
  見つけ損ねたときにデータを失わない、とは言えない (ユーザーが判断する点の 1 と 7)。

Non-Goals:

- 見つけられない写し方と巻き戻しで生じた、同じ (actor, seq) の食い違いを見つけること (ユーザーが判断する点の 7)
- パスワードの置き場所 (ユーザーが判断する点の 3)
- 同じ端末の中のフォルダの写し (今の保存先では起きない。今と同じく後の登録を開かない)

## Decisions

### 1. 用意のときに比べ、違えば開く前に振り直す (戻せる)

用意で登録の行を読めたフォルダ (`readFolder` の `ready`) ごとに、行の `deviceMark` と、端末の層が受け取った印を比べる。違えば:

1. 新しい actorId (乱数の UUID) を作る
2. 1 つの文で、行の actorId と `deviceMark` を書き換える (端末固有の DB の列を通す)
3. 書き換えた行で、ほかのフォルダとの actorId の重なりを調べ (今の作り)、ワークスペースを開く

書き換えに失敗したら、そのフォルダは開かずに「その他の失敗」の項目にする (古い actorId のまま開かない)。
`open` (登録) は、行に今の印を書く。`changeConnection` とログイン中のユーザの保存は印に触らない。

理由:

- 振り直しは、どの端末で起きても安全 (Context の試作)。この端末が新しい端末に見え、古い actorId の operation はほかの端末のものとしてログに残り、まだ配っていない分も同じ `id` で配られる (重複は `id` で除かれる)。
  だから「違えば理由を問わず振り直す」にでき、誤って見つけたときの代償は summary の項目が 1 つ増えることだけ
- 開く前に書き換えるので、古い actorId で記録する時間が無い。1 つの文なので、途中で落ちても行は前か後のどちらか
- 比べた案: 起動のたびに必ず振り直す (印が要らない)。summary の項目が起動の回数だけ増え、同期のたびに送るので採らない

### 2. 端末の層は印を文字列で受け取る (戻せる)

`createTerminal` の引数に `deviceMark: string` を足す (省略できない)。端末の層は、印の作り方 (OS の ID のハッシュか固定の値か) を知らない。
test の helper (`setupTerminal`・`setupFileTerminal`・DOM の `startHost`) は印を渡し、`restart` で別の印を渡せるようにする (写した端末の用意を、同じ保存先で印を変えて試す)。

### 3. web 版: ページが印を受け取り、Worker の名前で本体に渡す (戻せる。ユーザーが判断する点の 6)

ページ (`client-web/src/terminal.ts`) は、本体の Worker を作る前に、印を決める:

- `@tauri-apps/api/core` の `isTauri()` が真で、Android でない (`navigator.userAgent` に `Android` が無い) なら、Rust のコマンド `device_mark` (Decision 4) の結果。結果が null (OS の ID を読めない) なら `unknown`。
  Android の判定はページだけが持つ。Rust のコマンドはどの環境にも登録し、Android とそのほかでは無いことを返すので、判定が外れても起動は失敗しない (`unknown` になるだけ)
- この決め方はページの純粋な関数 (`isTauri`・Android か・`invoke` を受け取る) にし、node のテストで分岐 (ブラウザ・Android・PC 版で値あり・PC 版で無い・reject) を確かめる
- そうでなければ `unknown`
- `invoke` が reject したら、つなぐ処理を `TerminalSetupFailedError` で失敗にする (IPC が通らないのはプログラムの誤りで、黙って `unknown` に落とすと検出が止まったことに誰も気づかない)

そして、Worker の名前 (`new Worker(url, { name })` の `name`) に印を入れて Worker を作る。本体 (`host.ts`) は `self.name` を同期的に読んで、端末の層に渡す。
名前の作り方と読み方は client-core の 1 つの module (`device-mark.ts`。ページと本体の両方が import する) に置き、読めない名前は例外を投げる (`'started'` の前なので、ページの Worker の `error` → `TerminalSetupFailedError`)。

理由:

- Tauri の `invoke` はページでしか使えない。名前の形を 1 つの module に置くと、ページと本体の約束を型とテストが守る
- 乱数のファイル (承認した最初の案) は、どの経路でも何も見つけない (ブラウザのプロファイルを写せばファイルも写り、Android は写せない) のに、OPFS のファイル・その排他・シナリオが増える。
  固定の値なら、後で印の作り方を変えても 1 回振り直すだけ (2026-12-25 にユーザーが承認)
- 本体の材料をメッセージで送って待つ案は、ページが送り損ねると、失敗にならずに止まる壊れ方が増える。Worker の名前なら、本体はページを待たない
- Android では `invoke` を呼ばない (Rust の答えは常に無いので得が無く、`invoke` が決着しないと起動が止まる壊れ方だけが増える)。
  PC 版で `invoke` が決着しないと、ページの側のつなぐ処理が止まる。決着しないことがあるかは確かめていない (Linux のビルドで、起動が止まらないことを確かめる)

### 4. Rust のコマンド `device_mark` (戻せる。ユーザーが判断する点の 5)

`#[tauri::command] fn device_mark() -> Option<String>` (どの環境にも登録する。Android とそのほかでは `None`):

- OS の端末の ID を読み、`nomie-device-mark-v1:` とつないだ UTF-8 の SHA-256 の 16 進を返す (crate `sha2`)。生の ID は Rust の外に出さない (webview の JavaScript と Worker の名前に生の ID を渡さない。`machine-id(5)` の勧め)
- Windows: レジストリ `HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Cryptography` の `MachineGuid` (crate `winreg`。Windows のときだけ依存する。64 ビットの側を明示して読む)
- Linux: `/etc/machine-id`、無ければ `/var/lib/dbus/machine-id` の 1 行目 (空白を除いて空でなければ)。読めなければ `None`
- 読む処理とハッシュは Rust の関数に分け、`cargo test` で確かめる (読むファイルのパスを引数に取る)

アプリのコマンドは、Tauri 2 の既定では capability を置かなくてもどのウィンドウからも呼べる、と見込む (確かめていない前提。`client-tauri-base` の Decision 7 と食い違う。tasks の 0.2 で確かめる)。
`@tauri-apps/api` を client-web の依存に足す (`isTauri`・`invoke` だけを使う)。

比べた案: crate `machine-uid` (Windows・Linux・macOS を読む)。読む処理は数行なので自分で書き、依存を増やさない。

### 5. 同じ端末の中の actorId の重なりは今のまま (戻せる)

同じ印の 2 つのフォルダが同じ actorId を持つとき (同じ端末の中でフォルダを写した) は、印で見分けられない。今と同じく、後の登録を「その他の失敗」にする。
今の保存先では起きず、起きても同じキー (サーバの URL と名前) なので「同じワークスペースを 2 つ開かない」でも止まる。

### 6. 形式と固定ファイル

- `registrationTableDef` に `deviceMark: { type: string(), notNull: true }` を足す。`internal-tables.json` は手で直す (更新用の実行では書き換わらない)
- 今のワークスペースは「形式の変化」の項目になる (ユーザーが判断する点の 2)

### 7. 端末の層の項目の actorId の写しを消す (戻せる)

`terminal.ts` の項目 (`Registered.actorId`) は登録の行の actorId を写すが、どこからも読まれていない。用意で振り直すと古くなるので、写しを消す (正は登録の行だけ)。

## Risks / Trade-offs

- [Windows の `MachineGuid` が変わる] → 振り直すだけ。データは失わない
- [Tauri の PC 版で `invoke` が通らない] → 起動を失敗にする (Decision 3)。0.2 と Linux のビルドで確かめる
- [印が起動ごとに変わる環境 (Linux で `/etc/machine-id` が起動ごとに作られる構成、ルートを起動ごとに作り直す構成)] → 起動ごとに振り直し、actorId が summary とログに上限なく増える。受け入れる (ふつうの PC の Linux では `/etc/machine-id` は変わらない。nomie の Linux 版は確かめ用で、日々は使わない)。
  考え直す条件: そうした環境で使うことになったとき。そのときの案は、Linux では印を `unknown` にする
- [本体が Worker の名前を読み損ねる・Tauri の経路が後で壊れる] → 名前の往復とページの決め方は node のテストで落とすが、本体が実際に名前を読むことと、PC 版で印が本体まで届くことを落とす確かめは、リポジトリの `pnpm run check` に無い (ブラウザでの確認の期待値は `unknown`)。Linux のビルドの手で回す確かめと、Windows の自動確認で見る
- [イメージに焼き込まれた `/etc/machine-id` (同じイメージの端末が同じ印)] → 見つけられない側に落ちる。今と変わらない
- [client-tauri の別の作業と同じファイルを変える] → 合わせるときに手で直す。このスレッドの Rust の変更は、コマンド 1 つと依存 1 つに限る
- [Tauri の PC 版のプロファイルを別の PC に写しても開けない] → 印で見つける場面が無く、Rust のコマンドは効かない。tasks の 0.3 で先に確かめ、開けなければ 5 を取り下げる
- [見つけられない写し方と巻き戻し] → 今と同じく黙って食い違う (ユーザーが判断する点の 7)

## Migration Plan

移行は書かない。今のワークスペースは「形式の変化」の項目になり、外してから作り直す (ユーザーが判断する点の 2)。
