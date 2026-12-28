# Proposal

## Why

Android 版の nomie は、アプリを開いている間しか同期しない。中継サーバ (pinipi) は保存しないので、同期は 2 台が同時につながっているときだけ進み、
PC で書いたものは、スマホでアプリを開いて、そのとき PC もつながっていないと届かない。
ユーザーは、アプリを閉じていても Android で同期が続くことを頼んだ (2026-12-25。一般的なアプリのように一定間隔の同期でも、失うものによっては許容できる)。

同期の本体 (端末の層・DB・接続) は今、WebView のページの Worker で動くので、WebView が無いと何も動かない。
本体を WebView の外のどこで動かすかは、別の作業 (Tauri 版の保存先と本体の置き場所) が決める。
この change は、その決定に依らない外側 (Android に頼む予定・常時のサービス・通知・権限・従量制の回線の判定・設定の画面) だけを作り、
本体をつなぐ口を空けておく。方式 (定期・常時・プッシュ) は、保存先の設計が決まってからユーザーと詰め直す (2026-12-25 のユーザーの言葉)。

## What Changes

- client-tauri に Tauri のプラグイン `plugins/background-sync` (crate `tauri-plugin-background-sync`) を足す。処理は Kotlin の側にあり、Android だけで登録する
  - 設定 (`off` / `periodic` / `always` と、従量制の回線では同期しない) を SharedPreferences に持つ。既定は `periodic`
  - `periodic`: WorkManager の 15 分ごとの処理を予約する (従量制の回線では同期しない設定なら、従量制でない回線を条件にする)
  - `always`: 種類 `specialUse` のフォアグラウンドサービスを、常時の通知を出して動かす。回線が変わるたびに、つなぐか止めるかを決め直す
  - 端末の起動とアプリの更新の後に、設定を反映し直す
  - 同期の本体への口 `SyncEngine` を置く。今は何もしない実装 (`NotConnectedEngine`) だけで、最後に動いた時刻と結果 (`not-connected`) を記録する
  - 画面からのコマンド: 状態を読む・設定を変える・通知の許可を求める・電池の最適化の除外を求める
- client-tauri に capability `capabilities/background-sync.json` (Android だけ) を置く (閉じた change client-tauri-base の Decision 7「capability を置かない」を Android で改める)
- client-web の外枠の一覧の画面に、Android 版だけ「アプリを閉じている間の同期」の設定を出す。`@tauri-apps/api` を足さず、Tauri がページに置く invoke を使う
- vueutil にチェックボックス (`UiCheckbox`) と選択肢の組 (`UiRadioGroup`) を足す
- backlog に、本体をつなぐことと、プッシュで起こすこと (FCM / UnifiedPush) を書く

## Capabilities

### New Capabilities

- `background-sync`: Android 版で、アプリを閉じている間の同期の仕方を選び、Android に予定とサービスを頼み、画面に状態を出す

## Impact

- client-tauri: プラグインの crate と Kotlin、`Cargo.toml` (Android の依存)、`src/lib.rs` (登録)、capability
- client-web: `src/shell/background-sync.ts`・`use-background-sync.ts`・`BackgroundSyncSettings.vue`・`labels.ts`・`HomePage.vue`・`main.ts`
- vueutil: `components/checkbox`・`components/radio-group`
- Android の権限が増える: 通知・フォアグラウンドサービス (specialUse)・起動の後の再開・電池の最適化の除外を求める・回線の状態
