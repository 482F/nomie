# Review

## 結論

ユーザーの判断が要る。勧める案 7 の (b) と (a) が効くという前提が、今の同期の作りでは成り立たない。同じ (actor, seq) の 2 つの operation は同期でやりとりされないので、`seqConflict` はほとんど出ず、(b) の振り直しも、相手の方が自分の actorId の `seq` を多く持つときにしか起きない (試して確かめた)。
ユーザーは、実際より大きい効き目を見て 7 を選ぶことになる。terminal の spec の (b) のシナリオも、このままでは通らない。

## 指摘

### 7 の (a)・(b) の効き目が、summary で差分を求める今の同期では成り立たない。spec のシナリオ「巻き戻したログで開いた端末がつながる」は通らない

- 根拠:
  - 差分は summary (plugin・actor ごとに、1 から欠けずに持っている `seq` の最大値) で求める。相手は、要求した側の summary より大きい `seq` だけを返す (`client-core/src/operation-log.ts:478-517` の `getOperationsAfter`、`operation-sync.ts:283-317` の `fetchFrom`)。配るのは手元で書いた operation だけ (`operation-sync.ts:440-448`)。
    だから、2 つの端末が同じ (actor, seq) に別の operation を持つとき、その `seq` 以下の operation は取り寄せでやりとりされない。`seqConflict` (`plugin-runtime.ts:584-586`) が出るのは、配布 (`operate`) が受け取る側の既にある `seq` と重なった場合だけ
  - 試した (リポジトリの外の使い捨てのテスト。`test/src/helper/c2c.ts` の `createWorkspace` を使う。`test` と `SQL_YIELD=1` の両方で同じ結果):
    1. 巻き戻し: a (X) が t1 を書き、写しを取り、t2 を書いて c に届ける。a を止め、写しから同じ X で開き、つながる前に t3 を書き、つないでから t4 を書く。
       結果: c は t2・t4 を持ち t3 を持たない。写しから開いた端末は t3・t4 を持ち t2 を持たない。どちらの summary も `{ X: 3 }`。`seqConflict` は 0 件。写しから開いた端末に X の operation は 1 件も届かないので、(b) の「自分の actorId の、手元に無い operation を受け取る」も起きない。
       これは specs/terminal/spec.md の「巻き戻したログで開いた端末がつながる」と同じ手順で、THEN の「a は `seqConflict` と `actorReassigned` を出し、最後の operator の operation は新しい actorId で `seq` 1」にならない
    2. 見つけ損ねた写し: a と b が同じ X で、つながる前にそれぞれ 1 つ書く。a、b の順に c とつなぐ。
       結果: a と c は a の分だけ、b は b の分だけを持ち、3 台とも summary は `{ X: 2 }`。`seqConflict` は 0 件。その後 a が書いた分は b に届く (このとき (b) なら b が振り直す)
  - (b) が振り直すのは、つながった相手 (または配布の元) が、自分の actorId の `seq` を自分より先まで持つときだけ。つながる前に書いた数が、失った数 (巻き戻し) や相手が書いた数 (写し) 以上なら、つながっても何も起きない。
    巻き戻しでは、その後の書き込みは失った範囲の先なので新しい重なりは生じないが、写しでは、相手が次に書いて届くまで重なり続ける
- 確かさ: 確かめた (コードと、上の 2 つの実行)
- 放置した場合:
  - design.md:15 (ユーザーが判断する点 1 の帰結「7 を (b) にすれば、つながった時点で止まり」)、design.md:27 (7 の (a)「黙った食い違いが、気づける食い違いになる」)、7 の (b) の「原因を問わず、ほかの端末とつながった時点で止まる」、design.md:62 (Goals「同じ (actor, seq) ができたら、気づける」)、design.md:163 (Risks「`seqConflict` の知らせで気づける」) は、どれもよくある順で成り立たない。
    ユーザーはこれを見て (b) を選び、つながる前に書いた分は、(a) でも (b) でも黙って食い違ったまま戻らない
  - tasks 1.5 で spec のシナリオが通らず、CLAUDE.md の「実装の途中で止める」に当たる
  - 気づけるようにするには、同じ (actor, seq) の中身が違うことを見つける仕組みが同期に要る。それは `getOperationsAfter` の要求か応答の形を変える (通信の形式で、戻せない) ので、選ぶならユーザーが判断する点に載せる

### tasks の先頭に、7 の前提を確かめるタスクが無い

- 根拠: tasks.md の 0 は、Decision 1 の振り直し (0.1、試作で確かめ済み)、capability (0.2)、プロファイルの写し (0.3) だけ。7 の (b) を勧める根拠 (自分の operation が戻ってくれば見つけられる) は試作で確かめておらず、1.5 で初めて試す。0.1 の試作 `test/src/client-core/actor-reassign.proto.spec.ts` の 3 つ目のテストも、3 台目が片方しか持たないことだけを見ていて、`seqConflict` が出るかは見ていない
- 確かさ: 確かめた
- 放置した場合: 前の指摘のとおり、承認を得た後の実装の途中で前提が崩れる。CLAUDE.md の「確かめられる前提は、判断を求める前に確かめる」に反する

### proposal が design と食い違い、7 の (b) を含まない

- 根拠:
  - proposal.md:17・29・46 は、ブラウザ版と Android 版の印を「OPFS のフォルダの外 (`/nomie/device`) に置く乱数」とし、Capabilities の web-host に「OPFS の置き場所に `/nomie/device` を足す」と書く。design.md:11 と specs/device-mark/spec.md は固定の値 `unknown`。
    specs/web-host/spec.md の「OPFS の保存先」は MODIFIED に載っているが、`openspec/specs/web-host/spec.md` の同じ要件と一字一句同じ (比べて確かめた)
  - proposal の What Changes と Impact に、7 の (b) (実行中の actorId の振り直し、`seqConflict`・`actorReassigned` をハンドルの event にする、`operation-log.ts`・`plugin-runtime.ts`・`workspace.ts` の変更、登録に書く口を端末の層からハンドルに渡す) が無い
  - design.md:11 は固定の値に「(承認済み。乱数のファイルの案から変えた…)」と書く。ユーザーが承認したのは乱数のファイルの案 (proposal.md:29) で、固定の値は承認の後に変えたもの (design.md:5)
- 確かさ: 確かめた
- 放置した場合: ユーザーが proposal を読んで承認する範囲と、実装する範囲が違う。固定の値への変更は戻せる判断だが、承認されたものとして通る

### (b) では、ほかの端末が送る operation で、この端末の actorId を何度でも振り直させられる

- 根拠: architecture.md:48 は「メンバーの中の悪意のある ally (actor や seq の偽装を含む) は許容する」。(b) の条件 (actor が今の actorId で、ログに同じ `id` が無い) は、受け取った側では偽装と区別できない (specs/terminal/spec.md の ADDED の要件)。1 件ごとに新しい actorId が登録に書かれ、summary の項目がプラグインごとに 1 つ増え、以後の同期で送り続ける
- 確かさ: 仕組みは確かめた。偽装する ally が現れるかは推測
- 放置した場合: データは失わないが、summary が際限なく増えうる。architecture.md の「許容する」の範囲に、この影響が書かれていない

### 知らせの出し先が、Tauri の release のビルドでは見えない見込み

- 根拠: design の Decision 7 は、`seqConflict` と `actorReassigned` を web 版の本体のコンソールに出すだけ。`client-tauri/src-tauri/Cargo.toml` の `tauri` は features が空で、Tauri 2 は release のビルドで開発者ツールを開けない (Tauri の文書の記憶)
- 確かさ: 推測 (release のビルドで確かめていない)
- 放置した場合: 写しが起きうる唯一の場面 (Tauri の PC 版) で、知らせは誰にも見えない。1 つ目の指摘と合わせ、(a) の効き目はさらに小さい

### 「Android は写す手段が無い」は、確かめていない前提に乗る

- 根拠: design.md:14 は「Android は保存場所をバックアップと機種変更の移行から外してある (change `client-tauri-base` の Decision 8) ので、写す手段が無い」と書く。その Decision 8 (`openspec/changes/client-tauri-base/design.md:136,139`) は「未確認」「実際に外れるかは確かめない」と書いている。Android の印は固定の値なので、写されれば検出は (b) だけに頼る
- 確かさ: 前提が未確認であることは確かめた。機種変更のアプリが規則を無視するかは推測
- 放置した場合: 未確認の前提が、確かめた事実として「見つけられない」の一覧の外に置かれる

### 端末の層の項目が actorId の写しを持ち、(b) の後は古くなる

- 根拠: `client-core/src/terminal.ts:107` の `Registered.actorId` は、用意と `open` で行の値を写す (434・459・551 行目)。今はどこからも読まれていない (`grep` で確かめた)。(b) は実行中に登録の行とログの actorId を変えるが、この写しは変えない
- 確かさ: 確かめた
- 放置した場合: 今は害が無い。後でこの値を読む処理を足すと、古い actorId で動く。直し方: 読まれていない写しを消す

## ユーザーが判断すべきなのに、design に載っていない点

- つながる前に書いた重なりは、(a) でも (b) でも知らされない。(b) が止めるのは、相手の後の書き込みが届いてからの新しい重なりだけ (1 つ目の指摘)。7 をこの帰結で出し直す必要がある
- 重なりを本当に見つけるなら、同期の要求か応答の形 (通信の形式。戻せない) を変えることになる。変えないなら、そう決めたことを載せる
- 固定の値 `unknown` への変更は承認の後の変更で、承認されていない (3 つ目の指摘)
- (b) で、ほかの端末がこの端末の actorId を振り直させられること (4 つ目の指摘)

## 確かめられなかったこと

- Tauri 2 が、capability を置かないときにアプリのコマンドを許すか (tasks 0.2。ビルドしていない)
- WebKitGTK・WebView2 のプロファイルを別の PC に写したときに、OPFS のデータが開けるか (tasks 0.3)
- Tauri の release のビルドでコンソールが見えないこと (5 つ目の指摘)
- Android のバックアップと機種変更の移行から実際に外れているか
- Windows の `MachineGuid` が大きな更新や修復で変わらないか
- 上の 2 つの実行は c2c の helper (ワークスペース DB のファイルを写す) で行い、端末の層 (端末固有の DB と中身の DB を含むフォルダ) を通していない。結果は同期の作りだけで決まるので、端末の層を通しても変わらない見込み (推測)
- テストの全体は走らせていない
