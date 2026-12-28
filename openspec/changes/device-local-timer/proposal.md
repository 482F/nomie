## Why

ユーザー (2026-12-27): アラーム・タイマー・リマインダーを作りたい。アラームとリマインダーは同期し、タイマーは定義だけを同期して、動いているかどうかは端末ごとにする。
タイマーは、Android でアプリだけが再起動したときに、画面が動いているタイマーを見失う問題があり、端末ごとの状態の置き場所が無いために保留になっていた
(「プラグインごとの中身の分からない置き場」は「可能な限り避けたい。歯止めが利かなくなりそう」)。

ユーザー (2026-12-28 15:16 JST): 端末固有の設定は持てるようにする。端末固有の DB に置き、タイマーの起動の有無や (作るかは未定の) 通知の有無などが入る。
仕組みでは縛れないので、使うと eslint でエラーになる API にし、コメントでの注記を求めて濫用を抑える。
続けて、manifest での宣言・小さい上限・設定の画面で見せてプラグインを外したら消す、を足す案に「良いと思います。タイマーの設計を進めてください」。

調べると、端末固有の値の表 `device_values` と、それを読み書きする口 (`.device()` の `values`) は、change `builtin-file` で既にある。
ただし宣言も上限も無く、中身を使うプラグインの端末の部分 (`blobRefs` が要る) からしか使えない。
また、決めた時刻に鳴らす部分 (Android のアラームの予約、再起動の後の予約し直し、通知) は試作 (`claude-duet/media-alarm-proto`) だけで、プラグインから使う口が無い。

## What Changes

- **端末固有の設定 (device-local)**: プラグインの定義に `.deviceLocal({ 鍵: { schema, reason } })` で鍵を宣言し、端末の部分が `deviceLocal.get`・`set`・`update` で読み書きする。
  鍵は固定の名前だけ (16 個まで)、値は宣言したスキーマに合う JSON。大きさの上限は持たない (2026-12-28 のユーザーの考え)。宣言に無い鍵・スキーマに合わない値の書き込みは断る。
  置き場所は端末固有の DB の新しい表 `device_settings`。今の端末固有の DB には、開くときにこの表だけを足す (db-format の決まりを端末固有の DB に限って変える。登録し直しは要らない)。宣言から外れた鍵の値は、開くときに消す
- **eslint の規則 `nomie/device-local-reason`**: `deviceLocal` を使う文の直前に `// device-local: 理由` のコメントが無ければエラー。nomie の eslint の設定で使う (手本と自作のプラグインのリポジトリには eslint が無く、入れるのは別の作業)
- **設定の画面で見せる**: ワークスペースの画面に「この端末だけの設定」を出す (プラグイン・鍵・理由・大きさ・消す)。ユーザーのプラグインは、取り込みの確かめで宣言の一覧を見せる
- **上限の無い `values` を無くし、中身ごとの選択を端末に持たない**: `keepAll` は取り方だけを端末固有の設定に持ち、`fetch` で頼んだ中身は本体の記憶だけに持つ (閉じると止まる)。`evict` は取り方が `manual` のときだけ。
  今の端末の `keepAll` の値は捨てる。`.device()` は `blobRefs` の無いプラグインにも書ける (`wants` を除く)
- **端末の部分を中身の DB から切り離す**: 中身の DB が開けなくても、`deviceLocal`・`actions`・鳴らす一覧は動く。1 つのプラグインの端末の部分の呼び出しは 1 本の列に通す
- **鳴らす土台 (firing)**: 端末の部分が `firings()` で「この端末で、いつ・何を鳴らすか」の一覧を返し、本体がそれを OS の予約に写す。
  OS の側で起きたこと (通知から止めた・鳴らして止めた・時刻に鳴らせなかった) は `settle(events)` で端末の部分に返す。
  この change で作るのは口と web 版 (本体の Worker の timer)。Android (Kotlin のプラグイン `client-tauri/plugins/ring`) と PC (Rust の予約) は、Tauri でユーザーのプラグインを読む change の後の change で作る (下書き `firing-native-draft.md`)
- **タイマー (この change の外)**: ユーザーのプラグイン `f482.clock` (`482f/nomie-plugins` の `plugins/clock/`)。Tauri でユーザーのプラグインを読む change の後に作る。設計は design の Decision 7〜11、spec の下書きは `clock-timer-draft.md`。タイマーの定義 (名前・長さ) は operation で同期し、動いているもの (終わる時刻・一時停止の残り) はその端末の `deviceLocal` に置く。
  鳴らすのは始めた端末だけ。Android では動いている間、通知に残り時間を出し、通知から止められる。アプリだけが再起動しても、画面は `deviceLocal` から残り時間を戻す

## Capabilities

### New Capabilities

- `device-local`: 端末固有の設定の宣言・読み書き・消すこと・eslint の規則
- `firing`: 鳴らす土台 (端末の部分の `firings` と `settle`、本体の写し、各版の予約)

### Modified Capabilities

- `plugin`: 端末の部分 (`deviceLocal`・`firings`・`settle`、`blobRefs` の無いプラグインにも書ける、中身の DB から切り離す、1 本の列)
- `user-plugin`: 取り込みの確かめで端末固有の設定の宣言を見せる (この capability は change `user-plugins` の中にある)
- `ui-shell`: 「この端末だけの設定」の画面
- `change-notification`: 画面の側の追跡用の面に端末の部分の読むだけの関数 (`reads`) を足す
- `blob-sync`: `keepAll` が中身ごとの選択を持たない
- `db-format`: 端末固有の DB の `device_settings` に限り、表も記録も無ければ開くときに作る

## Impact

- client-core: `plugin/definer/` (`.deviceLocal`、`.device()` の型)、`plugin/type.ts`、`internal-tables.ts` (`device_settings`)、`db-format.ts` (端末固有の DB に表を足す)、新しい `device/device-local.ts` (上限、宣言の照合、消すこと)、
  新しい `device/device-host.ts` (端末の部分を `workspace-blobs.ts` から移す)、新しい `firing/` (本体の写し・出来事・保存先の口 `FiringPort`)、`plugin/device/keep-all.ts`、`plugin-api.ts`
- client-web: 本体の Worker の `FiringPort` (web)、ページの通知と音、`shell/` の「この端末だけの設定」、取り込みの画面
- client-tauri: この change では変えない (後の change)
- eslint: `eslint-rules/device-local-reason.ts` (nomie の設定と `482f/nomie-plugins` の設定)
- `482f/nomie-plugins`: eslint の設定 (この change)。`plugins/clock/` は後
- 端末固有の DB に表 `device_settings` が増える。今のワークスペースはそのまま開け、表が足される (この表に限って開くときに作る例外。前の版の nomie でもそのまま開ける)
- 公開する API の `.device()` の形と `keepAll` の型が変わるので、`apiVersion` を 2 に上げる。入れてあるユーザーのプラグインは取り込み直し
