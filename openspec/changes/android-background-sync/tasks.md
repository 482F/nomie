## 1. 部品と外側を作る

- [x] 1.1 vueutil に `UiCheckbox` と `UiRadioGroup` を足し、印が modelValue に従うようにする (確かめ: vueutil の `pnpm run check` と `pnpm run test:browser`、VRT の基準の画像を見る)
- [x] 1.2 `plugins/background-sync` の crate と Kotlin を作る (確かめ: Gradle で Kotlin をビルドし、単体テスト `SyncSettingsTest` と Android の lint が通る)
- [x] 1.3 client-tauri に Android だけで登録し、capability を置く (確かめ: `pnpm tauri android build --debug --apk --target aarch64` が通り、`aapt dump xmltree` でサービス・受け手・権限が manifest にある)
- [x] 1.4 外枠の一覧の画面に設定を出す (確かめ: `test/src/client-web/shell/background-sync.spec.ts` と `BackgroundSyncSettings.dom.spec.ts`、`pnpm run check`)
- [x] 1.5 backlog の client-tauri に、本体をつなぐことと、プッシュで起こすことを書く

## 2. 実機で確かめる (ユーザーの了承を得てから、WSL の adb で入れる)

- [x] 2.1 debug の APK を moto g24 に入れ、spec の「選んだとおりに Android に頼む」「常時のときに要る許可を求められる」「本体の口と最後の結果」のシナリオを確かめる
      (確かめ: 画面と通知、`adb shell dumpsys activity services`・`dumpsys jobscheduler`。
      2026-12-25: 画面の表示・定期の予約と実行・常時のサービスは実機で、通知の本文・起動の後・従量制はエミュレータで確かめた。実機の通知の許可と電池の最適化の除外は、ユーザーがボタンで選ぶので試していない)
- [x] 2.2 省電力を強制して (`adb shell dumpsys deviceidle force-idle`)、常時のサービスと定期の予約が残るかを見る (2026-12-25: このスレッドのエミュレータだけで行い、サービスは残った。実機では行っていない)

- [x] 2.3 アプリが前面に無いときに常時を始められない場合を扱う (確かめ: Kotlin の単体テスト、エミュレータと実機で常時を選び直す)

## 3. 本体をつなぐ (保存先と本体の置き場所が決まり、方式をユーザーと詰め直してから)

- [ ] 3.1 `SyncEngine` の実装を本体の置き場所に合わせて作り、`SyncEngines.current` に入れる
