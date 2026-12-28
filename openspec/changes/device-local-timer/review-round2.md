# Review

## 結論

直してから進める。タイマーの `runs` の値の形 (map と union) は、宣言に使うスキーマの書き方 (`@my/util/json/schema.ts`) では書けない。追跡用の面に `device` を足すことは、change-notification の spec の「追跡用の面に書く関数が無い」と食い違う。どちらも、実装の途中で「design に書いていない判断」になる。
ほかに、端末の部分の呼び出しを 1 本の列に通すと、`keepAll` の `evict` が止まる。`clock` のテーブルには、消した後の判定と後勝ちの列が無い。

## 指摘

### `runs` の値の形 (ID ごとの map と、3 つの形の union) は、宣言のスキーマで書けない

- 根拠: design Decision 10 は値を `{ [タイマーの ID]: { endsAt } | { pausedRemainingMs } | { missedAt } }` とし、Decision 1 は「値は宣言したスキーマ (body-schema と同じ `@my/util/json/schema.ts`) に合う JSON」「値の型は宣言のスキーマから導く」とする。
  tsutil の `src/json/schema.ts` (`ts` の枝。この file を最後に変えた commit は e8dc6406、2026-12-03) の先頭の注記は「キーの省略、union、任意のキーを持つオブジェクト (map)、任意の JSON を表す型は持たない」。`schemaTypes` にあるのは string・integer・real・boolean・literal・nullable・array・object・ref・lazy だけ。
  nomie の `openspec/specs/body-schema/spec.md:14` にも同じ文がある。`jsonObject` は `schemaTypes` の外で、プラグインの形には使わせない、と書かれている
- 確かさ: 確かめた (`/root/work/dev/tsutil` は別の版の tsutil で `src/json` が無い。読んだのは `/mnt/project-files/nomie.dev/tsutil` の写しと、nomie-patches の bundle の枝。これより新しい tsutil は見ていない)
- 放置した場合: 4.2 で、値を配列と nullable の形に直すか、tsutil のスキーマに map と union を足す (body の形の決まりにも及ぶ) かを、実装の途中で決めることになる。Decision 10 と clock-timer の spec の値の形を、書けるもの (例: `array(object({ id, endsAt: nullable(integer()), pausedRemainingMs: nullable(integer()), missedAt: nullable(integer()) }))`) に直す

### 追跡用の面に `device` (書く関数を含む `actions`) を足すことが、change-notification の spec と食い違う。その capability が変える一覧に無い

- 根拠: `openspec/specs/change-notification/spec.md:76` 「その面はプラグインのキーごとに `core` だけを持つ」、`:84-87` の Scenario「追跡用の面に書く関数が無い」(`operator` や `can` は型エラーで、実行時にも undefined)。
  design Decision 12 と plugin の spec の差分は、`actions` (`start`・`stop`・`setPolicy` などの書く関数) を追跡用の面に出す。proposal の Modified Capabilities に `change-notification` が無い
- 確かさ: 確かめた
- 放置した場合: spec が矛盾したまま archive される。`watch` の読む関数の中で書く action を呼ぶと、書く → `deviceLocalChanged` → 読み直し → 書く、の繰り返しになり、型でも spec でも止められない。
  読むだけの関数を分けて出すか、書く関数も出すことを change-notification の差分にして理由を書く

### 端末の部分の呼び出しを 1 本の列に通すと、`keepAll` の `evict` が止まる

- 根拠: design Decision 9 と plugin の spec は、1 つのプラグインの `actions`・`wants`・`firings`・`settle` を 1 本の列に通す。
  `plugin/device/keep-all.ts` の action `evict` は `await drop(blobs)` を返す。`blob/workspace-blobs.ts` の `drop` は `staleParts.add(plugin); await refresh()` で、`refresh` はそのプラグインの `refreshWants` (= `part.wants()`) を呼ぶ。
  `wants` が同じプラグインの列に入ると、列を持ったままの `evict` の後ろに並び、`evict` は `wants` の終わりを待つ。design が挙げる止まる例は「`firings` の中から自分の `actions` を呼ぶ」だけ
- 確かさ: 呼び出しの道はコードで確かめた。止まることは、design の列の書き方からの推論
- 放置した場合: `keepAll` を使うプラグイン (後の file など) で、中身を手元から消すと応答が返らない。blob-sync の evict のテストが時間切れで落ちて見つかるが、そこで列の例外 (`drop` の中の `wants` は列の外で呼ぶ、など) を design に無いまま決めることになる

### `clock` のテーブルに、消した後の判定と、`updateTimer` の後勝ちを持つ列が無い

- 根拠: design Decision 8 のテーブルは `clockTimers` (id・name・duration_ms・created_by) だけ。allow は「`updateTimer`・`removeTimer` は作った user だけ。定義が未着なら `WaitingError`」。
  `removeTimer` で行を消すと、並行した `updateTimer` (消した後に届く) は作った user を読めず、未着と区別できないので waiting のまま残る。収束のテスト (`test/src/helper/convergence.ts`) は waiting が残らないことを求める。
  message は同じ問題を `deleted` の列で解いている (`plugin/builtin/message/index.ts:267-296`、`message/table.ts:23`)。
  また、2 つの端末の `updateTimer` を届いた順に書くと、端末ごとに違う値になる。architecture.md の「受信した operation は届いた順に適用し、並べ替えない」(`document/architecture.md:186-187`) のため、tag の `rename` は lamport と operation の ID を持って後勝ちにしている (`plugin/builtin/tag/index.ts:221-236`)。同じ ID の `addTimer` が重なったときの扱いも書かれていない
- 確かさ: 確かめた (design の表と、既存のプラグインの解き方)。収束のテストが落ちることは推論
- 放置した場合: 4.1 の収束のテストで落ち、列 (`deleted`・後勝ちの lamport と ID) を design に無いまま足すことになる。operation の形 (判断する点の 4) は変えずに済むので、表と consume の規則を Decision 8 に書き足せば足りる

### 設定を `device_values` の中に `setting:` の接頭辞で置くことは、作業の方針の「文字列の一致での結びつき」を避けることに当たり、方針の既定 (構造で防ぐ) と逆向き

- 根拠: design Decision 3 は、内部の表を足すと既存の端末固有の DB が「形式の変化」で開けなくなるので、表を分けずに鍵の接頭辞で分けるとする (`db-format.ts:397-398` で、開く経路で内部の持ち主が無ければ違いになることは確かめた)。
  接頭辞に頼る箇所は、`values` の書き込みの断り・合計の上限の数え方・開くときに消す対象・「この端末だけの設定」の一覧・`values` の大きさの表示 (設定を除く) と、少なくとも 5 つになる。
  さらに、design は「`values` は `setting:` で始まる鍵を書けない」とするが、device-local の spec は「読み書きできない」とする。`DeviceValues.entries(prefix)` は `substr(key, 1, n) = prefix` で読むので (`blob/device-values.ts`)、`entries('')` (test の helper の `repository` が使う形。`test/src/helper/blob-plugin.ts`) は、断らなければ設定の行も返す。
  作業の方針は「互換性と差分の大きさは今はコストにならず」「同じ種類の間違いを起こせなくする案を既定にする」。端末固有の DB の形式の変化は、そのフォルダが「登録を読めない項目」になり、各端末で登録し直しになる (nomie の CLAUDE.md)
- 確かさ: 確かめた (コードと文書)。どちらを選ぶかは判断
- 放置した場合: 接頭辞を見落とした読み書き (`entries` など) が、設定を上限の外から読み書きする道になり、型でも表の形でも見つからない。design は「考え直す条件: 形式を変える機会があれば」とするが、その機会は今が一番安い。登録し直しの手間と比べる判断をユーザーに求める

### 鳴らした出来事を取り出してから `settle` が書くまでの間に本体が止まると、出来事が失われる

- 根拠: design Decision 6 の順は `FiringPort.drain(scope)` → `settle(events)` → `firings()` → `replace`。`drain` は取り出し (消す) で、`settle` が書き終えたことを口に返す段が無い。
  Android の裏の同期は 1 回 3 分まで (change `android-sync-engine` の決まり)。その本体が `drain` の後、`settle` の `update` の前に止まると、`fired`・`cancelled` は口からも `runs` からも消える。
  その走りは終わる時刻を過ぎたまま `runs` に残り、口は `(id, at)` を 1 日覚えているので、その間は `missed` にもならない
- 確かさ: 推論 (design の手順から)
- 放置した場合: 止めたはずのタイマーが、最大 1 日、画面で「動いている」(残りが負) と出る。取り出しと確定を分ける (`settle` の後に口に印を返す) か、`firings` の側で過ぎた走りを片付けるかを決める

### eslint の規則を「手本の eslint の設定で有効にする」と書くが、手本に eslint の設定が無い

- 根拠: design Decision 4 と tasks 2.2。手本の枝 (`b/nomie-plugin-sample/claude-duet/sample`、`b/nomie-plugin-sample-shared-libs/claude-duet/shared-libs`) には eslint の設定ファイルも、`package.json` の eslint の依存と script も無い (`check` は type-check と test だけ)。
  自作のプラグインをまとめるリポジトリ (change `user-plugin-build`) は nomie の中の esbuild で作り、eslint は通らない (design も「そこでは効かない」と書く)。
  また、規則は「`deviceLocal` を読む式を含む文の直前の行」を見るが、`.device(({ deviceLocal }) => ...)` の引数の分割代入を含む文は `definePlugin(...)...define()` の全体の文になる。その場合にどこに注記を書くかが決まっていない
- 確かさ: 確かめた (手本の枝のファイルの一覧と `package.json`)。引数の分割代入の扱いは design の文から読んだ
- 放置した場合: 2.2 が「手本に eslint を入れる」という別のリポジトリの作業 (依存の追加と `scan:deps` を含む) になり、tasks の規模が見えない。ユーザーが同意した「使うとエラーになる」抑止は、nomie のリポジトリの中のコード (ビルトインの `clock` と test) にしか効かない

### この change が乗る枝 (トレイ・QuickJS の本体・アラームの試作) が、今の枝に入っていない

- 根拠: `git merge-base --is-ancestor` で、`b/nomie-tray/claude-duet/tray`・`b/nomie-android-sync-engine/claude-duet/background-sync-core`・`b/nomie-media-alarm-proto/claude-duet/media-alarm-proto` のどれも `HEAD` (claude-duet/device-settings-timer) の祖先でない。
  `client-tauri/src-tauri/src/` にトレイのコードは無い。design は PC の予約を「トレイのプロセスの中の 1 本の thread」、Android を「試作の `plugins/media` を移す」「QuickJS の本体から JNI」とし、tasks の 0.1 は `android-sync-engine` の本体で確かめる
- 確かさ: 確かめた
- 放置した場合: 0.1・3.3・3.4 を始める前に、3 つの枝をどの順にどこへ入れるかを決めることになる。tasks の先頭に、入れる順 (と、ぶつかる箇所) を置く

### web 版で、ページを開き直した後に音を鳴らせるかが、確かめていない前提に無い

- 根拠: design Decision 6 の web は「ページが音を鳴らして通知を出す」。ブラウザの自動再生の決まりは、ページにユーザーの操作 (sticky activation) が無いと、音のある再生を断ることが多い。clock-timer の spec の「アプリだけが再起動する」は、始めた後に開き直したページで鳴らす場面になる。design の「確かめていない前提」の web は、Worker の timer の間引きだけを挙げる
- 確かさ: 推測 (ブラウザの決まりの一般的な振る舞いから。browser-check で走らせていない)
- 放置した場合: 開き直したページでは、時刻に通知だけが出て音が鳴らない。前提に足し、3.2 の browser-check で、操作の無い開き直しの後に鳴るかを確かめる

### `wants` を返さないことの検査が、`define()` から、ワークスペースを開く時点に移る

- 根拠: 今は `plugin/definer/index.ts:516-518` が、`blobRefs` の無い `.device()` を `define()` で断る。新しい plugin の spec は「`wants` を返す端末の部分を…型の検査を外して読み込むと失敗する」。`wants` を返すかは、端末の部分の関数を呼ぶまで分からず、その関数を呼ぶのはワークスペースを開いた後 (`blob/workspace-blobs.ts` の `createDeviceParts`)。
  取り込みの確かめ (`client-web/src/user-plugins/import.ts`) は core を読み込んで照らすが、ワークスペースは開かない。design は「実行時は読み込みで `wants` の有無を照らす」とだけ書き、開く時点で失敗したときにワークスペースが開けなくなるのか、その端末の部分だけを外すのかを書いていない
- 確かさ: 呼ぶ場所は確かめた。失敗の扱いが無いことは design の文から
- 放置した場合: 型を外したユーザーのプラグインを取り込むと、取り込みは通り、次にワークスペースを開いたときに初めて失敗する。失敗の範囲を design に書く

### 鳴らす一覧の 64 件の上限を超えると、そのプラグインの予約がすべて更新されなくなる

- 根拠: firing の spec は「形に合わない一覧は、前の一覧のままにして」、design Decision 6 は「1 つのプラグインに 64 件まで」。Decision 7 は後でアラームを同じ `clock` に足す。
  アラームの件数で 64 件を超えると、新しく始めたタイマーと止めたタイマーも予約に写らなくなる
- 確かさ: 推論 (spec の文から)
- 放置した場合: アラームを足したときに、タイマーが黙って鳴らなくなる。今は戻せる判断なので、超えたときの扱い (時刻の近い順に 64 件で切る、など) を一行書いておけば足りる

### `update(鍵, fn)` の `fn` の中から端末固有の DB を読むと止まる

- 根拠: design Decision 1 は `update` を「読んで書き換えるまでを 1 つのトランザクションで」とする。`local-db.ts` の `run` は 1 本の列で、注記に「処理の中から `run` を呼ぶと止まる」。`fn` が async で、中で `deviceLocal.get` (別の鍵) を呼ぶと止まる。その間は、登録の行を含む端末固有の DB のすべての読み書きが待つ
- 確かさ: 列の振る舞いは確かめた。`fn` の型 (同期か) は design に無い
- 放置した場合: プラグインの作者が async の `fn` を書くと止まる。`fn` を同期の関数に型で限れば防げる

## ユーザーが判断すべきなのに、design に載っていない点

- 端末固有の設定を、`device_values` の中に接頭辞で置くか、別の表にするか。別の表にすると、今の端末固有の DB は「形式の変化」で開けなくなり、各端末 (web・Windows・Android) でワークスペースを登録し直す。接頭辞のままだと、上限の外の読み書きを防ぐのは接頭辞の検査だけになる
- ユーザーが同意した「使うと eslint でエラーになる」抑止が効くのは、nomie のリポジトリの中のコードだけであること。手本と自作のプラグインのリポジトリには eslint が無く、入れるなら別のリポジトリの作業になる

## 確かめられなかったこと

- nomie が今使っている tsutil の版 (`/root/work/dev/tsutil` は `src/json` を持たない別の版で、`link:../../tsutil` が指す先と合わない)。スキーマの指摘は、手に入る最新の `ts` の枝 (schema.ts の最後の変更は 2026-12-03) で確かめた
- design が「確かめていない前提」に挙げたもの (QuickJS の本体から JNI で `:ring` の ContentProvider に書けること、Chronometer の逆算がロック画面で進むこと、アプリの更新の後の予約、トレイの Rust の thread から止める窓を出せること、Worker の timer の間引き)。実機と実行環境が要る
- eslint の RuleTester が nomie の flat config で動くか (走らせていない)
- Android の `:ring` のプロセスから、本体 (アプリのプロセスの QuickJS) へ「出来事を溜めた」を知らせる道 (design は「本体に知らせる」とだけ書く)
