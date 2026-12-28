## 0. 先に確かめる前提

- [x] 0.1 eslint の RuleTester が nomie の flat config で動くこと

## 1. 端末固有の設定 (client-core)

- [x] 1.1 定義の `.deviceLocal` (鍵の規則・数・理由・スキーマ (`jsonObject` を断る)。`PluginDefinition.deviceLocal`) (確かめ: definer のテストと型のテスト)
- [x] 1.2 内部の表 `device_settings` と印 `addableOnOpen`、端末固有の DB でその表だけを開くときに作る。`internal-tables.json` を手で直す (確かめ: db-format のシナリオ)
- [x] 1.3 `deviceLocal` の口 (スキーマ、同期の `fn` の `update`、値の変わらない書き込みで知らせない、`deviceLocalChanged`) (確かめ: device-local のシナリオ)
- [x] 1.4 開くときに使われない設定と `device_values` の行を消す (1 つのトランザクション) (確かめ: ファイルの保存先で開き直すテスト)
- [x] 1.5 `.device()` の形 (外側は `core` だけ、呼び出しごとの context、終わった後の context を断る、読む context、`values` を無くす) と、型を `blobRefs` の有無で分ける (`refs`・`drop`・`wants`) (確かめ: 型のテストと plugin のシナリオ)
- [x] 1.6 端末の部分を `workspace-blobs.ts` から `device/device-host.ts` に移し、中身の DB を待つのを参照・消す・`wants` だけにする。プラグインごとの 1 本の列と、`drop` が要る一覧と写しから先に外して `wants` を列の外で呼び直すこと (確かめ: 中身の DB が開けないときのテスト、`SQL_YIELD=1`)
- [x] 1.7 `keepAll` (取り方を端末固有の設定に、頼んだ取り寄せを本体の記憶に、`evict` は `manual` だけ)、テストの helper の `repository` を合わせる (確かめ: blob-sync のシナリオ)
- [x] 1.8 端末の部分の `reads` を画面の側の公開面と、画面の側の `watch` の追跡用の面に足し、境を越えて届く `deviceLocalChanged` で読み直す (確かめ: change-notification のシナリオ)
- [x] 1.9 端末の層のハンドルに `deviceLocal.describe`・`clear` (確かめ: 境を越えるテスト)
- [x] 1.10 `apiVersion` を 2 に上げ、手本 (`nomie-plugin-sample`) を新しい形に合わせて取り込み直せることを確かめる (手本の取り込み直しは確かめていない: 手本のリポジトリがこの作業の範囲に無い)

## 2. lint の規則

- [x] 2.1 `eslint-rules/device-local-reason.ts` と RuleTester のテスト
- [x] 2.2 nomie の `eslint.config.ts` で有効にする
- [ ] 2.3 `482f/nomie-plugins` に eslint の設定を入れ、この規則を有効にする (手本は backlog。この作業の GitHub の範囲に無いので残した)

## 3. 鳴らす土台 (口と web 版)

- [x] 3.1 client-core `firing/`: `Firing` の形の検査、`FiringPort` (replace・peek・ack・retain・出来事の知らせ)、本体の写し (scope ごとの列とまとめ) と `settle`、`(id, at)` で二度鳴らさない、登録を外すときに消す (確かめ: firing のシナリオをメモリの口で)
- [x] 3.2 web: 本体の Worker の口、ページの音と通知、`missed`、操作の無い開き直しの後に音を断られたとき (確かめ: browser-check のシナリオ。node のテストで確かめ、browser-check のシナリオは backlog)

## 4. 画面と締め

- [x] 4.1 「この端末だけの設定」の画面 (vueutil の部品を使う。足りない部品は vueutil に足す)
- [x] 4.2 取り込みの確かめに宣言の一覧
- [ ] 4.3 `pnpm run check`・`test:yield`・`mutate --since`
- [x] 4.4 architecture.md (端末固有の設定の判断、`device_settings` に限って開く経路で作る例外、鳴らす土台、中身ごとの選択を持たないことと「選んだものだけ置く」の書き直し) と backlog
  (ワークスペースからプラグインを外す操作、手本の eslint、Tauri でユーザーのプラグインを読む change、Android と PC の鳴らす土台 (`firing-native-draft.md`)、タイマー (`clock-timer-draft.md`)、PC の自動起動、direct boot、mp3 の音、アラームとリマインダー)

## この change の後

1. Tauri (PC と Android の QuickJS の本体) でユーザーのプラグインを読む change
2. Android と PC の鳴らす土台の change (`firing-native-draft.md`。最初に、QuickJS の本体から JNI で `:ring` の ContentProvider に書けることと逆の知らせ、更新の後の予約、Chronometer の逆算を moto g24 で確かめる。前提の枝 (トレイ・`background-sync-core`・`media-alarm-proto`) を入れる順も決める)
3. `482f/nomie-plugins` の `plugins/clock/` (`clock-timer-draft.md`)

archive は change `user-plugins` の後 (user-plugin の capability がその change にある)
