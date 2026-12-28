## 0. 先に確かめる前提

- [ ] 0.0 この枝に入っていない前提の枝 (トレイ `claude-duet/tray`、QuickJS の本体 `background-sync-core`、アラームの試作 `media-alarm-proto`) を入れる順と、ぶつかる箇所を決める
- [ ] 0.1 Android: change `android-sync-engine` の QuickJS の本体から、JNI で `:ring` のプロセスの ContentProvider に予約を書き、アプリを閉じた状態の裏の同期から書き換えて鳴ること、逆に通知から止めたことが開いている本体に届くこと (moto g24。WSL の決まりに従う)。崩れたら止めて報告する
- [ ] 0.2 Android: アプリの更新の後に予約が消えるか (`MY_PACKAGE_REPLACED` で予約し直して鳴るか)、Chronometer の逆算の通知がロック画面で進むこと
- [ ] 0.3 PC: トレイのプロセスの Rust の thread から、止める窓と通知を出せること (Linux で確かめ、Windows は手で)

## 1. 端末固有の設定 (client-core)

- [ ] 1.1 定義の `.deviceLocal` (鍵の規則・数・理由・スキーマ。`PluginDefinition.deviceLocal`) (確かめ: definer のテストと型のテスト)
- [ ] 1.2 内部の表 `device_settings` と、端末固有の DB の記録の無い内部の持ち主を開くときに作る決まり。`internal-tables.json` を手で直す (確かめ: db-format のシナリオ)
- [ ] 1.2b `deviceLocal` の口 (スキーマ、上限 4 KiB、同期の `fn` の `update`、`DeviceLocalTooLargeError`、`deviceLocalChanged`) (確かめ: device-local のシナリオ)
- [ ] 1.3 開くときに使われない設定を消す (1 つのトランザクション) (確かめ: ファイルの保存先で開き直すテスト、db-format の記録が変わらないこと)
- [ ] 1.4 `.device()` の形 (外側は `core` だけ、呼び出しごとの context、終わった後の context を断る、読む context) と、型を `blobRefs` の有無で分ける (`values`・`refs`・`drop`・`wants`)。読み込みで `wants` を照らす (確かめ: 型のテストと plugin のシナリオ、blob-sync の既存のテスト)
- [ ] 1.5 端末の部分を `workspace-blobs.ts` から `device/device-host.ts` に移し、中身の DB を待つのを参照・消す・`wants` だけにする。プラグインごとの 1 本の列と、`drop` が要る一覧から先に外して `wants` を列の外で呼び直すこと、値の変わらない書き込みで知らせないこと (確かめ: 中身の DB が開けないときのテスト、keepAll の evict、`SQL_YIELD=1`)
- [ ] 1.6 端末の部分の `reads` を画面の側の公開面と、画面の側の `watch` の追跡用の面に足し、境を越えて届く `deviceLocalChanged` で読み直す (確かめ: change-notification のシナリオ)
- [ ] 1.8 `apiVersion` を 2 に上げ、手本 (`nomie-plugin-sample`) を新しい形に合わせて取り込み直せることを確かめる
- [ ] 1.7 端末の層のハンドルに `deviceLocal.describe`・`clear` (確かめ: 境を越えるテスト)

## 2. lint の規則

- [ ] 2.1 `eslint-rules/device-local-reason.ts` と RuleTester のテスト
- [ ] 2.2 nomie の `eslint.config.ts` で有効にする (手本と自作のプラグインのリポジトリに eslint を入れるのは backlog)

## 3. 鳴らす土台

- [ ] 3.1 client-core `firing/`: `Firing` の形の検査、`FiringPort` (replace・peek・ack・retain・出来事の知らせ)、本体の写し (scope ごとの列とまとめ) と `settle`、`(id, at)` で二度鳴らさない (確かめ: firing のシナリオをメモリの口で)
- [ ] 3.2 web: 本体の Worker の口、ページの音と通知、`missed`、操作の無い開き直しの後に音を断られたとき (確かめ: browser-check のシナリオ)
- [ ] 3.3 PC: Rust の予約の thread (データのフォルダごとの scope)、通知と止める窓 (確かめ: Linux の tauri-driver、Windows は手で)
- [ ] 3.4 Android: `client-tauri/plugins/ring` (試作の `plugins/media` の鳴らす部分、SQLite と ContentProvider、予約し直しの受け手、残り時間の通知と「止める」) (確かめ: moto g24)
- [ ] 3.5 Android: QuickJS の本体からの JNI (0.1 で作った道を本番にする)

## 4. タイマー (ビルトインの `clock`)

- [ ] 4.1 定義・operation・allow・テーブル (`deleted`、`addTimer` の先勝ちと作り直し、`updateTimer` の後勝ち)・形式の固定 (確かめ: 収束の fixture と commands、format-lock)
- [ ] 4.2 端末の部分 (`runs`・actions・`firings`・`settle`) (確かめ: clock-timer のシナリオ)
- [ ] 4.3 画面 (`src/ui/clock/`: 定義の一覧と編集、始める・一時停止・止める、残り時間、終わった時刻、通知の許可を求める)

## 5. 画面と締め

- [ ] 5.1 「この端末だけの設定」の画面 (vueutil の部品を使う。足りない部品は vueutil に足す)
- [ ] 5.2 取り込みの確かめに宣言の一覧
- [ ] 5.3 `pnpm run check`・`test:yield`・`mutate --since`
- [ ] 5.4 architecture.md (端末固有の設定の判断、`device_settings` に限って開く経路で作る例外、鳴らす土台、「選んだものだけ置く」と `values` の関係) と backlog (プラグインを外す操作と一緒に消すこと、`values` を小さな口に替えること、PC の自動起動、direct boot、mp3 の音、アラームとリマインダー)

archive は change `user-plugins` の後 (user-plugin の capability がその change にある)
