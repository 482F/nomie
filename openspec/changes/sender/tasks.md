# Tasks

検証は `pnpm run check` (type-check → test → lint)。client-core を変えたら `pnpm run mutate --since <着手したときのコミット>` も走らせる。

## 0. 前提

- [x] 0.1 pinipi の change `drop-box` と、change `device-local-timer` (`addableOnOpen`) が入っていることを確かめる。`addableOnOpen` が印のある複数の表を扱えることを確かめる (design Decision 7 の条件)。無ければ止める
- [x] 0.2 送り手の lamport が小さいことで書き換わる値が、宣言できる type に無いことを、宣言する最初の type の change (RSS) で点検すると決め、backlog に書く

## 1. テスト (先に書き、今の版で落ちることを確かめる)

- [x] 1.1 `test/src/client-core/plugin/builtin/sender.spec.ts` と、`fixture/sender.ts`・`commands/sender.ts` (収束)。spec `builtin-sender` のシナリオ
- [x] 1.2 `test/src/client-core/plugin/sendable.spec.ts` と型のテスト。spec `plugin` の宣言のシナリオ (テスト用のプラグインに宣言を足す)
- [x] 1.3 `test/src/client-core/drop-intake.spec.ts` (c2c の helper の中継サーバで、投函口を使う)。spec `drop-intake` のシナリオ (lamport の上限、宣言されていない type、並ぶ取り消し、初めて取り出す端末、暗号の無い端末を含む)
- [x] 1.4 `test/src/client-core/sender-register.spec.ts` と `test/src/sender/sender.spec.ts`。spec `sender-runtime` のシナリオ
  - 済: `test/src/sender/sender.spec.ts` (送り手の部品と資格の形)、`test/src/client-core/sender-register.spec.ts`
- [x] 1.5 spec `db-format` の、表の無い端末固有の DB を開くシナリオ
  - `test/src/client-core/db-format.spec.ts` の「投函の取り込みの表も開くときに作る」(2 つのシナリオ)

## 2. 実装

- [x] 2.1 定義の builder の `.sendable` (DB の形式の記録には入れない)。投函の本文の形 (`version`・`coreVersion`・`plugin`) をコアの形式の固定 (`core-format.ts`・`core-format.json`) に足し、コアの版を上げるときに古い外枠を変える関数が要ることをテストで固定する
  - 実装で変えた点: 本文の形は `core-format.json` に足さず、`client-core/src/drop-body.ts` と `test/src/client-core/drop-body.spec.ts` で固定した。`core-format.json` の固定は版ごとの追加しか書けず、本文の形を足すとコアの版を上げることになり、ally との同期が止まるため。コアの版を上げるときに古い外枠を変える関数が要ることは、同じテストが `coreFormatVersion` を固定して示す
- [x] 2.2 `client-core/src/plugin/builtin/sender/` と、ビルトインの一覧・形式と収束の固定ファイル (`UPDATE_FORMAT=1 pnpm run test`)
- [x] 2.3 `client-core/src/internal-tables.ts` に `drop_cursor` と `drop_pending` (`addableOnOpen`)、`internal-tables.json` を手で直す
- [x] 2.4 `plugin-runtime.ts` の `applyReceived` の内側を分け、`applyDropped` (照らし合わせを同じ `exclusive` の中で) を足す。`applied` の出どころ `dropped` と、operationSync が配る対象への追加。欠番の取り寄せが空で終わった欠番を接続の間覚える
- [x] 2.5 `client-core/src/drop-intake.ts` (取り出しと照らし直しの 1 本の列・保留・読んだ番号・`dropRejected`・`dropsMissed`・`unsupported`) と、`workspace.ts` の開く手順と接続の手順への組み込み
- [x] 2.6 ハンドルの `registerSender`・`revokeSender`・`listSenders` と、接続したときと `sender` の `changed` での取り消しの後追い。`eslint.config.ts` の `operateAs` の規則の文言と CLAUDE.md を、送り手の登録でも使う形に直す。境 (`terminal-channel/`) を越える口
- [x] 2.7 パッケージ `sender/` (`@nomie/sender`: `initSender`・`openSender`・`send`・`flush`・`setServerUrl`。公開の口を 1 本の列に通す。送り手の DB を形式の記録で照合する)。`eslint.config.ts` に境界 (Node だけ。client-web と test を import しない)
  - 送り手の DB は内部の DB の種類 `sender` (表 `sender_config`・`sender_seq`・`sender_outbox`) として `internal-tables.ts` に足し、`internal-tables.json` を手で直した。資格の形 (`nomie-sender.1.`) は `client-core/src/sender-credential.ts` (登録の側も使う)
- [x] 2.8 client-web の送り手の画面 (vueutil の部品。足りない部品は vueutil に足す)
  - 外枠の「送り手」(sender を読み込んだワークスペースだけ) から開く `SendersPanel.vue`。振る舞いは `use-senders.ts` (一覧を sender の `watch` と接続の変化で読み直す・送る前に分かる理由を日本語で出す・資格は閉じるまで持つ・コピー)。
    送ってよい type を選ぶために、ハンドルに `getSendableTypes()` (読み込んだプラグインの `.sendable` の写し) を足した。vueutil に足した部品は無い。
    DOM のテストは、送り手に送らせてよい type を宣言したテスト用のプラグイン (`test/src/helper/sendable-plugin.ts`。DOM のテストが import できる一覧に足した) を、本体の Worker の `sendablePlugin` で開けるようにして試す
  - 残した点: 取り込めるか (`unknown`・`supported`・`unsupported`) は変わっても知らせが無いので、画面は一覧を読み直したときに写す (接続の直後は `unknown` のままのことがある)。取り込めない端末の文言が遅れて出るだけで、登録は本体が断る
  - 変異テスト (--since a7127a2): 送ってよい type の並べ方の比較の `<` と `<=` (名前は重ならない) のほかに生き残り無し

## 3. 確認

- [x] 3.1 照らし合わせを 1 つずつ外して、対応するテストが落ちることを確かめる (公開鍵・取り消し・actor・user・allowed・宣言・lamport = seq・上限・本文の形と版・1 つのプラグイン・failed)
- [x] 3.2 `pnpm run check`、`pnpm run test:yield`、変異テスト。生き残りは理由を報告に書く
  - 済 (2.1・2.2・2.7 の分): 変異テスト 97.7% (2 つの条件とも)。生き残り 3 件は等価として `mutator.accepted.json` に記録した (先勝ちの比較の `<=` と `<`、saveSender の await)
  - 済 (取り込みと登録の分、--since ac899a3): 2 つの条件とも、`mutator.accepted.json` に記録した等価なもの (列の中の await、早い戻り、今の接続かの防御、dropSupported が false の経路、境の二重の検査) のほかに生き残りは無い。変異テストで、取り出しのたびの照らし直しが抜けていたことが分かり、足した
- [ ] 3.3 `node client-web/scripts/browser-check.ts` (本体と境を変えるので)。Chromium で X25519 と Ed25519 の取り込みが動くこと
- [ ] 3.4 Windows の Tauri 版で、投函を取り込めることを確かめる (WebView2 の X25519・Ed25519)

## 4. 文書

- [x] 4.1 architecture.md に「送り手は投函口から取り込む」を足し (前提・考え直す条件・守る仕組み)、「サーバは中継のみ」「ユーザとログイン」(自動の取り込みの user) を直す。
      backlog に残る限界 (欠番、取り消しで捨てる投函、送り手の DB の写し、Android の部品 (段取りの 4)、パスワードを変える画面での取り消しの記録) を書く
- [ ] 4.2 change `device-local-timer` を先に archive し、そのあとで spec `db-format` の差分を、archive した要件 (「`device_settings` に限り」) を MODIFIED にして書き直してから、この change を archive して specs に反映する

## この change の後

- [ ] 5.0 パスワードを生成する機能 (backlog) を、5.2 で送り手を VPS に置く前に作る。識別子を混ぜても、送り手と中継サーバが同じ VPS なら、その VPS を破った者に総当たりされうる

- [ ] 5.1 change `android-drop-crypto`: change `android-sync-engine` の後で、QuickJS の本体の polyfill に X25519 と Ed25519 を足す (design の段取りの 4)。最初に Rust の crate と moto g24 での速さを確かめる
- [ ] 5.2 RSS のプラグインの change で、送ってよい type の宣言と、VPS で動かす送り手の処理を作る。ユーザーのプラグインにするなら、`.sendable` の API への公開と、Node で定義を読むこと

## 実装の記録

- 段取り 3 以降は、端末ごとの設定 (`addableOnOpen`) とユーザープラグインを合わせた枝 (claude-duet/tauri-user-plugins) の上の claude-duet/sender-intake で作った
- 0.1: `addableOnOpen` は持ち主ごとに判定するので、印のある複数の表を扱える (`drop_cursor`・`drop_pending`)
- 照らし合わせは `client-core/src/drop-check.ts`、取り出しと照らし直しの列は `client-core/src/drop-intake.ts`。`dropsMissed` は `{ reason: 'gap', fromSeq, toSeq }` と、番号の系列が変わったときの `{ reason: 'reset' }` の 2 つの形にした。保留の期限切れは `dropRejected` の理由 `expired` で知らせる
- 1.5 (表の無い端末固有の DB を開くシナリオ) は、change `device-local-timer` の db-format のテストが `addableOnOpen` の持ち主ごとに確かめているので、新しいテストは足していない
