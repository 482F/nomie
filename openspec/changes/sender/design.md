# Design

## ユーザーが判断する点

ユーザーが決めたこと:

- 2026-12-28: pinipi が暗号化したまま預かる。預かり用の鍵の組はパスワードから導出する。送り手の operation の user は送り手ごとの handle
- 2026-12-28 (1 回目の点検のあと): 公開鍵の封と署名のまま進める。Android の本体 (QuickJS) に X25519・Ed25519 の部品を足すまで、Android は取り込まない (Decision 9 と段取り)。
  送り手に許す type は、プラグインが宣言する (Decision 3)

この design で新しく判断が要る点 (戻せない側):

1. **送り手の登録と取り消しを、ビルトインのプラグイン `sender` の operation にする** (Decision 1)。勧める案
   - どの端末でも同じ送り手の一覧になり、取り消しも全端末に広がる。登録・取り消しできるのは、ログインしたメンバー (user が null でない) なら誰でも
   - 戻せない: operation の形 (送り手の ID・公開鍵・actor・handle・表示名・送ってよい type の一覧)
   - 別の案: 端末ごとに登録を持つ。登録した端末しか取り込めず、その端末が長くオフラインだと届かない
2. **送り手が送れるのは、プラグインが「送り手が送ってよい」と宣言した type の body だけ** (Decision 3)。勧める案
   - 宣言した type は、operation を作る関数 (DB を読む) を通さず、送り手が body を作ってスキーマで確かめる。DB を持たない送り手が、読む関数を空の状態で呼ぶことは無い
   - 宣言する type は、新しい record を作るだけで、既存の record (ほかの人のものも、同じ送り手や同じ handle の前の送り手が作ったものも) を書き換えないものに限る。送り手の lamport は seq と同じで、メンバーとも、登録し直す前の同じ handle の送り手とも大小が決まらないため。
     body に中身 (blob) の番号を持たない (送り手は中身を運べない)。これらは型でも検査でも守れず (blob の番号は定義の時点で確かめる。Decision 3)、プラグインの点検で守る。
   - ビルトインの tag・message・user・sender の type は、どれも宣言しない。送り手の投稿にタグを付ける、などは、それを宣言する新しい type を作るときに決める
3. **送り手の operation の lamport は seq と等しくする。取り込む端末は、lamport と seq が等しく 2^32 以下であることを確かめる** (Decision 4)。勧める案
   - 上限が無いと、2^53-1 の lamport の投函 1 件が同期で全端末に広がり、以後どの端末の operation も数の上限を超えて捨てられ、ワークスペースが止まる (1 回目の点検)
   - lamport が seq の順に増えないと、端末どうしの取り寄せが止まりうる (3 回目の点検)。ログの前後と比べる確かめは、端末ごとのログの中身で結果が変わる (4 回目の点検) ので、どの端末でも同じ結果になる「lamport = seq」にする
   - 送り手の lamport とメンバーの lamport の大小は決まらない (送り手が多く送れば大きくなる)。だから宣言する type は、どの lamport でもほかの人の record を書き換えないものに限る (判断の点 2)
4. **取り消したら、取り消しの前に投函されたものも取り込まない** (Decision 5)。勧める案
   - いつ奪われたかを端末は知らない。投函口の側でも、取り消すとその送り手の投函は消える (pinipi の change `drop-box`)。既にどこかで取り込んだものは、同期で広がる
5. **送り手の DB を失ったら、登録し直す** (Decision 6)
   - 送り手の seq は送り手の DB にしか無い。DB を失って同じ資格で続けると、seq が 1 から振り直され、受け手では重なりとして黙って捨てられる。そこで、資格は送り手の DB を作るときに 1 度だけ取り込み、以後は DB から読む。DB が無ければ動かない
   - 限界: DB のファイルを写して 2 つの送り手で使うと、同じことが起きる (端末の写しと同じ。backlog の「同期の改善」)

6. **送り手の seq の欠番を、この change では飛ばさない** (Decision 11)
   - 端末どうしの取り寄せは、(plugin, actor) ごとに欠けずに持つ範囲しか渡さない。送り手の投函がどの取り込む端末にも入らずに消えると、それより後の送り手の operation は、投函口から直接取り込まない端末 (今は Android、30 日より後に加わる端末) に広がらない
   - 欠番の原因を減らす: 大きさは seq を振る前に確かめる (pinipi の `seal`)。読み込んでいない・宣言していない type の投函は捨てずに保留する。残る原因は、すべての取り込む端末が 30 日つながらないことと、壊れた送り手 (検査に落ちる投函)
   - 段取りの 4 のあとは、Android も投函口から直接取り込むので、30 日以内につながる端末には欠番が効かない
   - 別の案: 送り手の actor の summary だけ「最大の seq」で比べ、欠番を飛ばす。同期の形 (送り手かどうかを同期の層が知る) が変わるので、実際に起きたときに考える

7. **投函の本文の形: `{ version, coreVersion, plugin, operations }`。1 件の投函には 1 つのプラグインの operation だけを入れる** (Decision 4)。投函口と配った送り手に残るので戻せない
   - `version` は投函の本文の形の版 (1)、`coreVersion` は中の operation の外枠のコアの形式の版。どちらも形式の固定 (`core-format.json`) に入れる
   - 手元より新しい `coreVersion` は保留し、端末を新しくすれば取り込む。古い `coreVersion` は、コアの形式の版を上げる change が、古い外枠を新しい外枠に変える関数を足して取り込む (足さないと固定のテストが落ちる)。VPS の送り手を端末と同時に更新しなくても、投函は捨てられない
   - 1 つのプラグインに限るのは、どの端末も読み込まないプラグインが混ざった投函のせいで、ほかのプラグインの seq まで欠けないようにするため
8. **送り手を登録し直すときは、取り消し済みの送り手の handle を使い回せる** (Decision 2)。勧める案
   - 登録し直す場面は多い (パスワードの変更、送り手の DB の喪失、type の追加)。そのたびに新しい handle にすると、user の一覧 (メンションの候補) に古い handle が増える。使い回す理由はこれだけ
   - 宣言した type は record を作るだけで、既存の record (前の送り手が作ったものも) を書き換えない (判断の点 2) ので、使い回しで書き換えの権利が引き継がれることは無い
   - 使い回せるのは、`sender` の一覧で取り消し済みの送り手の handle だけ (人の handle と、生きている送り手の handle は使えない)。user の `register` は既にあるので記録しない
   - サーバの URL の変更で登録し直さずに済むのは、サーバの DB (ワークスペースの識別子と投函者) を写して移したときだけ (送り手の DB の URL を書き換える口を置く。Decision 6)。新しいサーバでワークスペースを作り直すなら、識別子が変わり、すべての送り手を登録し直す
9. **送り手の資格だけでは、ワークスペースのパスワードを総当たりできない** (pinipi の change `drop-box` の判断の点 7)
   - 投函の鍵の導出にワークスペースの識別子 (資格に入らない) を混ぜるので、送り手を置いた機械が破られても、資格からはパスワードを試せない (3 回目の対応で「試せる」としたのを、4 回目の点検で直した)
   - 効くのは、送り手を置く機械とサーバが別のときだけ。予定どおり送り手と中継サーバを同じ VPS に置くと、その VPS を破った者はサーバの DB の材料で試せる
   - だから、パスワードを生成する機能 (backlog) を、最初の送り手を VPS に置く前に作ることを勧める (段取りの 5 の前)

戻せる判断: 保留の期限 (30 日)、取り出しの時機、画面の形、送り手の DB の形、資格の文字列の中の nomie の部分 (版を持つ)、`dropRejected` と `dropsMissed` の知らせの形。

いちばん自信の無い点: 段取りの 4 が入るまで、Android だけを使う期間があると、投函は期限で消え、その送り手の seq に欠番が残る (ユーザーが判断する点の 6)。消えたと分かる場合は知らせる (Decision 8)。

## 段取り

1. pinipi の change `drop-box` (投函口)
2. nomie の change `device-local-timer` (端末固有の DB に、開くときに表を足す仕組み。別の作業で進行中)
3. この change `sender`。PC 版 (Windows・Linux の Tauri) と web 版が取り込む。Android は取り込まない (Decision 9)
4. nomie の change `android-sync-engine` (Android の本体を QuickJS に移す。別の作業で進行中) が入ったあとで、新しい change `android-drop-crypto`: QuickJS の本体の `crypto.subtle` の polyfill に、Rust の側の部品で X25519 (PKCS#8 の import・raw の書き出し・ECDH) と Ed25519 (import・署名・検証) を足す。
   入れば、Android の本体も定期の同期も、この change のまま取り込める (`dropSupported()` が true になる)
   - 確かめること: Rust の crate (ring は使い捨ての X25519 の秘密鍵しか受けないので、固定の秘密鍵を読める別の crate が要る見込み)、moto g24 での速さ (取り出し 1 回あたり)
5. 最初の送り手 (RSS)。RSS のプラグインの change で、送ってよい type の宣言と、VPS で動かす送り手の処理を作る。VPS の準備を待つ。
   RSS をユーザーのプラグイン (`482f/nomie-plugins`) にするなら、`.sendable` をユーザーのプラグインの API に出し (`apiVersion` を上げる)、`@nomie/sender` が Node でユーザーのプラグインの定義 (Vue などを nomie から受け取るビルド) を読めるようにする。どちらにするかはその change で決める

## Context

- operation の外枠は `{ id (UUIDv7), plugin, type, version, body, actor, seq, lamport, user }`。受信した operation は、外枠の検査 (`checkStampedOperation`。lamport と seq は 1 以上の安全な整数) を通してログに入り、consume される (`plugin-runtime.ts` の `applyReceived`。`exclusive` の中)
- `exclusive` は入れ子にすると止まる (`operation-log.ts`)
- 定義の `operation` は `{ repo, plugins }` を受け取り、message の `post` はタグを、`edit` は版を読む (`plugin/type.ts`、`plugin/builtin/message/index.ts`)
- summary は (plugin, actor) ごとに 1 から欠けずに持つ seq の最大値で、端末どうしの取り寄せはその差分を返す (spec `operation-sync`)。重なった (plugin, actor, seq) は `seqConflict` を出して捨てる
- 自動の取り込みで作る operation の user は null とする決まりがあり、見直しを残している (architecture「ユーザとログイン」)
- user の `register` の allow は、body の handle と operation の user が等しいときだけ許す。`operateAs` は `workspace.ts` だけが使える
- 端末固有の DB に表を足すと、記録の無い既存の登録が「形式の変化」で開けなくなる。change `device-local-timer` が、内部の持ち主の印 `addableOnOpen` で、開くときに足せる表を表す
- pinipi の change `drop-box`: メンバーは `registerDropper`・`revokeDropper`・`listDroppers`・`fetchDrops(afterSeq)`・`dropSupported`・`dropsAvailable`。`fetchDrops` は `{ oldestSeq, lastSeq, drops }` を返し、1 回は 512 KiB まで。
  信じる単位は投函者の公開鍵で、`dropperId` は名乗る値。投函者は `createDropClient(url, credential).drop({ dropId, body })`

## Goals / Non-Goals

Goals:

- 送り手は、ワークスペースのデータを読めず、受け手と同時にオンラインでなくてよい
- 送り手の operation は、登録したとおりの actor・user と、宣言された type でだけ、ワークスペースに入る
- 取り込んだ operation は、今の同期でほかの端末にも広がる

Non-Goals:

- 何を送るか (RSS の取得など)。プラグインごとの change
- 送り手がワークスペースの状態を読むこと
- 送り手の operation を、ほかの端末からの同期のときにも確かめること
- Android での取り込み (段取りの 4)

## Decisions

### Decision 1: ビルトインのプラグイン `sender`

type は 2 つ。

- `register({ senderId, publicKey, actor, handle, displayName, allowed })`: `senderId` は pinipi の投函者の ID、`publicKey` はその署名の公開鍵 (pinipi の形の文字列)、`actor` は送り手の actor (登録する端末が作る UUID)、
  `allowed` は `{ plugin, type }` の一覧 (重複なし、空でない)
- `revoke({ senderId })`

規則:

- 許可: どちらも、operation の user が null でないこと。`register` は handle が規則に合うこと (版によらない判定だけ)
- 同じ `senderId` の `register` が重なったら、ログの順で前のものを残す (先勝ち。後から前のものが届いたら作り直す)
- `revoke` は `register` より先に届いてもよい (取り消した印だけを残し、`register` が来ても取り消したまま)。取り消しは戻せない
- 理由: 送り手の一覧は、全端末で同じでないと、取り込む端末ごとに結果が変わる。先勝ちと取り消しの勝ちは、届いた operation の集合だけで決まる
- 表: `senders` (senderId・publicKey・actor・handle・displayName・allowed (json)・取り消し・登録の operation の id と lamport)
- `sender` の type は、送り手が送ってよい type として宣言しない (Decision 3)
- 守る仕組み: 形式の固定、収束の fixture と commands (ビルトインの一覧に足すと、無ければ型エラー)

### Decision 2: 登録と資格

ハンドルの `registerSender({ handle, displayName, allowed })`:

1. ログインしていなければ失敗にする。`dropSupported()` が false なら失敗にする
2. handle が規則に合わない、手元の user か送り手の一覧に既にある (取り消し済みの送り手の handle は使い回せる。ユーザーが判断する点の 8)、`allowed` に読み込んでいないか送り手が送ってよいと宣言されていない type がある、のどれかなら失敗にする
3. pinipi の `registerDropper()` で投函者を作る (投函者の ID・公開鍵・資格が返る)
4. `sender.register` を記録し、続けて、handle が user の一覧に無ければ `operateAs(handle)` で `user.register(handle, displayName)` を記録する
5. 4 のどちらかに失敗したら、`sender.register` を記録できていれば `sender.revoke` を記録し、`revokeDropper` を試みて失敗にする。`revokeDropper` もできなければ、投函口に登録だけが残る (資格は渡っていないので投函はされない)
6. 資格の文字列を返す: `nomie-sender.1.` に、JSON `{ url, dropper (pinipi の資格), actor, handle, allowed }` の base64url を続けたもの

- 資格は秘密 (署名の秘密鍵を含む)。端末は保存せず、画面で 1 度だけ見せる
- `revokeSender(senderId)` は、`sender.revoke` を記録してから `revokeDropper` を呼ぶ。サーバの取り消しに失敗しても (オフラインなど)、operation で全端末が取り込みをやめる。
  接続して同期を許したあとと、接続中に `sender` の `changed` を受けたときに、`listDroppers` にあって `sender` で取り消し済みの投函者を、サーバでも取り消す (後追い。どこかの端末がつながっていれば、取り消しの operation が届いた時点で投函口も止まる)
- ハンドルの `listSenders()` は、`sender` の一覧に、投函口に登録が残っているか (`onServer`) を添えて返す。パスワードを変えると投函口の登録が消えるので、送り手は「外れた」と出る。
  パスワードを変える画面 (backlog [4]。未実装) を作るときに、変えたあとですべての送り手の `sender.revoke` を記録する
- `listSenders()` は、投函口にあって `sender` の一覧に無い投函者も「投函口だけにある登録」として返し、画面から取り消せる (ほかの端末の `sender.register` がまだ届いていないだけのこともあるので、自動では消さない)
- 理由: サーバを先にすれば、途中で失敗したときに残るのはサーバの登録だけで、資格は渡っていない。`sender.register` が残る場合は、取り消しを記録して使えない送り手を残さない

### Decision 3: 送り手が送ってよい type の宣言

定義の builder に `.sendable({ <type>: true })` を足す。宣言できるのは、そのプラグインの type だけ (型で検査する)。body のスキーマに中身 (blob) の番号を持つ type の宣言は、定義の時点で例外にする。

- 送り手の部品は、宣言した type について、引数ではなく body を受け取り、そのプラグインの body のスキーマで確かめて operation にする (operation を作る関数を呼ばない)
- 宣言は、DB の形式の記録には入れない (表も consume の結果も変えないので、変えても作り直す理由が無い。入れると既存のワークスペースの全プラグインの記録と食い違う)
- 宣言の変更を見つける仕組みは無い。ビルトインはどれも宣言しない。ユーザーのプラグインは、フォルダの sha256 の固定 (取り込み直しが要る) で、コードの変更そのものが目に見える
- 宣言する type の条件は 3 つ: 新しい record を作るだけで既存の record を書き換えないこと (ユーザーが判断する点の 2 の書き方)、operation の関数 (正規化や ID の作り方) を通らないスキーマに合うだけの body でも consume と allow が壊れないこと、body に中身 (blob) の番号を持たないこと。
  3 つ目は、`.sendable` が、body のスキーマに blob の番号を持つ type を宣言したときに定義の時点で例外を投げて守る。1 つ目と 2 つ目は守る仕組みを置けない。プラグインの点検で守る
- 取り込む端末も、その type が自分の読み込んだ定義で宣言されているかを確かめる (Decision 4)

### Decision 4: 取り込みの照らし合わせ

取り出しはログの列の外で行い (サーバとの往復で投稿と同期を止めないため)、照らし合わせと適用は pluginRuntime の新しい口 `applyDropped(drops)` が 1 回の `exclusive` の中で行う (照らし合わせのあとで `revoke` が適用される隙間を作らない)。
`applyDropped` は、`applyReceived` と同じ外枠の検査・記録・適用・再試行の処理 (内側の関数を分けて共有する) の前に、投函ごとに次を確かめる:

1. `body` が `{ version, coreVersion, plugin, operations }` で、`version` が 1、`operations` が `plugin` の operation の外枠の配列であること (外枠の検査は `checkStampedOperation`)。`coreVersion` が手元より新しければ保留し、古ければ変える関数で今の外枠にしてから確かめる
2. `sender` の一覧に `dropperId` があり、取り消されておらず、登録の `publicKey` が `dropperPublicKey` と等しいこと
3. 各 operation の `actor` が登録の actor、`user` が登録の handle、(plugin, type) が登録の `allowed` にあり、かつ読み込んだ定義で送ってよいと宣言されていること
4. 各 operation の `lamport` が `seq` と等しく、2^32 以下であること (ユーザーが判断する点の 3)。
   理由: 取り寄せは lamport の順に上限 (500 件) で区切って返し、summary が進むのは「ある actor の operation は seq の順に lamport も大きくなる」からなので (architecture「同期の追いつきの方針」)、順が逆の送り手の operation は、それを持たない端末の取り寄せを、ほかのメンバーの分も含めて止めうる

- 2 で一覧に無いとき、3 で (plugin, type) が `allowed` にあるのに、読み込んでいないか読み込んだ定義が宣言していないときは、保留する (Decision 5)
- 取り消されていれば捨てる。1、3 の actor・user・`allowed`、4 を満たさなければ投函ごと捨てる。`failed` (pinipi が確かめられなかったもの) も捨てる
- 捨てたものは、ハンドルの `dropRejected` の event (理由・送り手の ID・番号) で知らせる。画面での扱いは `broken` と一緒に後で決める
- 取り込んで適用した operation は、手元で作った operation と同じく、接続中の ally に配る (`applied` の出どころ `dropped`。operationSync が配る対象に足す)。waiting か ignored になったものは配らない (次の取り寄せで届く)。どの端末も同じ投函を取り込むので、配られた側は id で重複を除く。
  理由: 受信と同じ扱いでは、つながっている ally (取り込めない Android など) に、次に ally を検知するまで届かない
- 理由: 投函から来たことは、ログに入ったあとには残らないので、確かめられるのはこの時点だけ。受信の経路は内側の関数を共有して 1 つのまま
- 守る仕組み: spec `drop-intake` のシナリオのテスト。照らし合わせを 1 つずつ外して落ちるかを確かめる (tasks)

### Decision 5: 保留と取り消し

- 保留する投函 (Decision 4) は、端末固有の DB の表 `drop_pending` (番号・投函者の ID・公開鍵・`dropId`・本文・受けた時刻) に置く。受けた時刻から 30 日で捨てる
- 照らし直しは、取り出しと同じ 1 本の列 (ハンドルごと) で、開いたとき・取り出しのたび・`sender` の `changed` のときに行う。保留を書くのも同じ列の中で、読んだ番号を進める前に行う (判定と保留の書き込みの間に登録が適用されても、次の照らし直しが拾う)
- 取り消した送り手の投函は、取り消しの前に投函されたものも捨てる (ユーザーが判断する点の 4)
- 理由: 登録の operation は、登録した端末がほかの端末と同期するまで届かないので、投函が先に届くことはよくある。番号を進めずに止めると、その送り手のせいでほかの送り手の投函も止まる

### Decision 6: 送り手の実行の部品 (`@nomie/sender`)

新しいパッケージ `sender/` (`@nomie/sender`。Node だけで動く。client-core の定義の型とスキーマの検査と、pinipi の `createDropClient` を使う):

- `initSender({ credential, dbPath })`: 送り手の DB を作り、資格を取り込む。DB が既にあれば失敗する
- `openSender({ dbPath, plugins })`: DB を開く。無ければ失敗する (資格を取り込み直さない。ユーザーが判断する点の 5)。`plugins` は資格の `allowed` の type を宣言した定義を受け付ける
- `setServerUrl(url)`: 送り手の DB の中継サーバの URL を書き換える (サーバを移したとき。資格の鍵は変わらない)
- 公開の口 (`send`・`flush`・`setServerUrl`) は 1 本の列に通す。tsutil の sql-store は走っているトランザクションの中で 2 つ目を始められず、外の文もそのトランザクションに入るため
- `send(items)`: `items` は `{ plugin, type, body }` の一覧。1 回の `send` を 1 件の投函にする。DB の 1 つのトランザクションで、各 operation に id (UUIDv7)・actor・(plugin ごとの) seq・lamport・user (handle)・版を付け、body をスキーマで確かめ、pinipi の `seal` で封をし、`tooLarge` なら何も書かずに失敗する (seq を振らない)。
  封をした投函をそのまま未送の列に書き、送り直しも同じ封を送る (封の形を nomie に写さない)
- 未送の列は古い順に送る。結果が `stored`・`duplicate` なら消す。つながらない・`quotaExceeded` なら残して、次の `send` か `flush()` で同じ投函 ID で送り直す。`unknownDropper` なら残したまま送り手を止め、`SenderRevokedError` を投げる (取り消しかパスワードの変更。登録し直す)
- lamport は seq と同じ値にする。seq が 2^32 を超えるなら送らない (Decision 4 の上限)
- 1 回の `send` の `items` は 1 つのプラグインのものだけ (違えば失敗する)
- 送り手の DB は、nomie の形式の記録 (`db-format.ts`) で照合する (内部の持ち主の種類 `sender`)。形が変わったら開かず、移し替えを書くか登録し直すかを、そのときに決める (内部の表の固定のテストが、形の変更に気づかせる)
- 理由: 送り手はワークスペース DB を持たないので、読む関数は使えない (空の状態で呼ぶと、メンバーの端末と違うものを作る)
- 登録した送り手の `allowed` は後から変えられない。type を足すときは登録し直して、資格を配り直す

### Decision 7: 端末固有の DB の表と、読んだ番号

- 端末固有の DB の内部の持ち主に `drop_cursor` (1 行。読んだ番号) と `drop_pending` を足し、どちらも `addableOnOpen` の印を付ける (change `device-local-timer`)。spec `db-format` の「端末固有の DB の形式」の持ち主の一覧を直す
- 開くときに足してよい条件は、「`addableOnOpen` の印の無い内部の持ち主の記録がすべて今の形式と等しく、印のある持ち主のそれぞれは、表も記録も揃っているか、どちらも無い」とする。
  change `device-local-timer` の design は 1 つの表だけの例外として書いているので、その実装が印のある複数の表を扱えることを先に確かめる (tasks 0.1)
- 読んだ番号は、取り込みを確定してから書く (落ちても、同じ投函を取り込み直すだけで、id で重複が除かれる)
- `fetchDrops` の `lastSeq` が読んだ番号より小さければ、番号の系列が変わった (サーバの DB を戻した、移した) とみなし、`dropsMissed` を出して、残る最も古い番号の 1 つ前から読み直す。
  限界: 古い写しに戻したあと、読んだ番号より先まで新しい投函が積まれてから取り出すと、見分けられない
- 後から加わる端末は、残っている投函をすべて取り出し直す (既定の上限でワークスペースあたり最大 100 MiB、RSS の見積もりでは 6 MiB 弱)。受け入れる
- 取り出しは、接続して同期を許したあと (識別子を保存したあと) と、`dropsAvailable` を受けたときに行う。1 つのハンドルで同時に 1 つだけ走らせ、`lastSeq` に届くまで繰り返す

### Decision 8: 読めなかった投函の知らせ

- 1 回の投函の量の目安: RSS は 1 件の記事を 1 回の投函にする (1〜2 KiB)。投函口の既定の上限 (投函者ごとに 2 万件・20 MiB を 30 日) で、1 日 100 件なら 1 割ほど
- 読んだ番号を持つ端末が取り出したときに、`afterSeq + 1 < (oldestSeq ?? lastSeq + 1)` なら、ハンドルの `dropsMissed` の event (読めなかった番号の範囲) で知らせる。
  これは「この端末が読めなかった」ことで、ほかの端末が取り込み済みのこともある (その分は同期で届く)
- 読んだ番号を持たない端末 (初めて取り出す、後から加わった) は、`oldestSeq` の 1 つ前から始め、知らせない

### Decision 9: 投函の暗号の無い実行環境

- `dropSupported()` が false の端末は、取り出しを始めず、ハンドルの状態に `dropIntake: 'unsupported'` を出す。送り手の operation は、ほかの端末が取り込んだものが同期で届く
- 今は Android の本体 (QuickJS) がこれに当たる。段取りの 4 で部品を足せば、コードを変えずに取り込みを始める
- 代わりに、Android だけを使っている間は、投函は取り込まれない (PC 版か web 版のどれかが、期限の 30 日のうちにつながる必要がある)

### Decision 10: 画面

client-web のワークスペースの外枠に、送り手の一覧 (投函口に残っているか)・登録 (handle・表示名・送ってよい type を、宣言された type から選ぶ)・資格の表示 (1 度だけ、コピー)・取り消しを置く。vueutil の部品を使う。

### Decision 11: 送り手の seq の欠番

この change では欠番を飛ばさず、原因を減らす (ユーザーが判断する点の 6)。

- 大きさの失敗は seq を振る前に分かる (Decision 6)。サーバの `tooLarge` は、1 件の上限が通信の形式の定数なので起きない
- 同じ欠番の後ろの operation を受けるたびに全 ally から取り寄せ直すことを避けるため、operationSync は、`sender` の一覧にある actor について、欠番による取り寄せがすべての ally で成功して何も記録しなかった欠番を、その接続の間は覚えて、同じ欠番では取り寄せ直さない。
  メンバーの actor と、失敗した取り寄せ (時間切れなど) は覚えない (今の取り戻しを弱めない。戻せる判断)
- 読み込んでいない・宣言していない type は捨てずに保留し、30 日のうちにその定義を読み込んだ端末が開けば取り込む (Decision 4・5)
- 取り消したあとの投函と、送り手を止める `unknownDropper` は、その actor の最後の部分の欠けなので、後ろに operation が無く、広がりを止めない (登録し直すと actor が変わる)
- 残るのは、すべての取り込む端末が 30 日つながらないときと、検査に落ちる投函を作る壊れた送り手

## Risks / Trade-offs

- 資格が漏れる → 宣言された type で、量の上限まで偽のものが入る。取り消せば投函口からも消え、入ったものは普通の record として消す。パスワードが短ければ、パスワードを当てられてワークスペースのすべてを読まれる (ユーザーが判断する点の 9)
- 取り込む端末だけが確かめる → 悪意のあるメンバーの端末は、確かめずに広げられる (今の信頼の前提と同じ)
- 送り手の handle は自己申告の handle と重なりうる (オフラインの別の端末で同じ handle にログインした人)。宣言された type は新しい record を作るだけなので、送り手は何も書き換えない。重なった人が送り手の作った record を直せるかは、そのプラグインの allow による
- すべての端末が 30 日以上つながらない → 投函は消え、その送り手の summary が止まる (いちばん自信の無い点)
- 取り消しで、まだ取り込んでいない正しい投函も捨てる

## Migration Plan

- ビルトインの `sender` は、用意のときにすべての登録に足される (change `ensure-plugins`)
- 端末固有の DB の 2 つの表は、開くときに足す (Decision 7)。既存のワークスペースは作り直さない

## Open Questions

- なし
