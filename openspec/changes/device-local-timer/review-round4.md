# Review

## 結論

直してから進める。端末固有の DB の「開くときに内部の表を作る」は、architecture.md の確定した判断と、残す db-format の 2 つの要件に食い違い、`device_settings` 以外の内部の表にも広がっている。
`.device()` の形と `keepAll` の型を変えるのに「公開する API は足すだけで `apiVersion` は変えない」としていて、`plugin-api.ts` が書いている決まりと違う。本体の側の `watch` に `device` を足す置き場所も決まっていない。
どれも実装の途中で design に無い判断を要する。`apiVersion` を上げるかどうかは、ユーザーの判断が要る。

## 指摘

### 「記録の無い内部の持ち主を開くときに作る」が、architecture.md の判断と残す要件に食い違い、`device_settings` 以外にも効く

- 根拠:
  - `document/architecture.md:454-455` の確定した判断は「開く経路では内部の持ち主を作らない: …記録の表が無いか内部の持ち主の記録が欠けていれば形式の変化…端末固有の DB も開く経路では作らず」。`:465-466` の理由は「定義が変わった後に `CREATE TABLE IF NOT EXISTS` が古い表を黙って使い続け、ログと食い違うことを防ぐ」。
    design はこの判断を変えるが、どの判断を上書きするかを書いていない。tasks 5.4 の architecture.md の更新の一覧にも無い
  - db-format の差分は「端末固有の DB の形式」だけを MODIFIED にする。今の `openspec/specs/db-format/spec.md:39-46`「記録の無い持ち主のテーブルを作る」(「内部の持ち主…のテーブルは、DB を作るときにだけ作る…既存の DB を開くときは作らない」) と
    `:80-91`「形式の違う DB を開かない」(「記録の表があって内部の持ち主 (…端末固有の DB の表) の記録が無いとき…も、違いとして開かず、何も作らない」) はそのまま残る。archive した後の spec は互いに食い違う
  - 差分の規則は「記録の無い内部の持ち主」全体にかかる。端末固有の DB の内部の持ち主は `registration` と `device_values` も含む (`client-core/src/internal-tables.ts:252-256`)。
    作る関数は `store.table(tableDef).init()` (`internal-tables.ts:50-52`) で、tsutil の `init()` は `CREATE TABLE IF NOT EXISTS` に書き換える (`tsutil/src/sql-store/interface.ts:376-384`)。
    そのため、表はあって記録だけが無い `device_values` や `registration` は、表の形を確かめずに今の形式の記録が書かれる。architecture.md の理由がちょうど防いでいた形
- 確かさ: 確かめた (文書とコードを読んだ。古い表が黙って使われることは走らせていない)
- 放置した場合: archive の後の spec と architecture.md が、どちらの振る舞いが正しいかを決めない。壊れた記録の端末固有の DB が「形式の変化」でなく、形の分からない表のまま開く。
  規則を「この change で足した持ち主 (`device_settings`) の表も記録も無いときだけ作る」に狭め、残る 2 つの要件と architecture.md の判断を一緒に直す

### `.device()` の形と `keepAll` の型を変えるのに、`apiVersion` を変えないとしている

- 根拠: `client-core/src/plugin-api.ts:5` と `client-core/src/user-plugin/manifest.ts:9` は「名前を消すか型を変えたら `apiVersion` を上げる」とする。`definePlugin` と `keepAll` はこの入口から出ている (`plugin-api.ts:8-17`)。
  この change は `.device(関数)` の関数が受け取るものを `{ core, refs, values, drop }` から `core` だけに変え、各関数が呼び出しごとに context を受け取る形にする (plugin の差分)。`keepAll()` の返す関数の形も変わる。
  それでも proposal の Impact は「公開する API は足すだけで、`apiVersion` は変えない」とする。ユーザーが判断する点の 2 は、別案のコストとして「`apiVersion` を上げて、入れてあるプラグインの取り込み直しが要る」を挙げており、採った案ではそれが要らないように読める。
  守る仕組みも無い: `test/src/client-core/user-plugin/api.spec.ts:4-8` は名前だけを固定し、「型の変化はここでは落とせない」と書いている。
  加えて、action が context を何番目の引数で受け取るか (画面から呼ぶ形と、`ExposedDevice` が外す引数) は design にも spec にも無い。これも作者のプラグインのリポジトリに残る公開の形
- 確かさ: 確かめた (コードと文書)。今、`.device` を自分で書くユーザーのプラグインがあるかは確かめていない (手本のブックマークは使わない)
- 放置した場合: `apiVersion` 1 のまま、`.device` を自分で書いた写しが、読み込みの検査を通った後に `refs` や `values` が無くて実行時に壊れる。ユーザーは、採った案にも公開する API の破壊が含まれることを知らずに承認する

### 本体の側の `watch` (plugin-runtime) に `device` を足すと、依存の向きが逆になる

- 根拠: change-notification の差分は「plugin-runtime は…`watch` を持つ。…面はプラグインのキーごとに `core` と…`device` (`reads`) だけを持つ」とする。
  今、端末の部分は plugin-runtime の公開面の core を受け取って作られる (`client-core/src/workspace.ts:381-399` で `pluginRuntime.expose(...)` の後に `createWorkspaceBlobs({ coreOf: … exposed[name]!.core })`)。design の `device/device-host.ts` も同じく core に依存する。
  plugin-runtime の `watch` (`plugin-runtime.ts:606-630`) が `reads` を呼び、`deviceLocalChanged` を購読するには、後から作る device-host に plugin-runtime が依存することになる。DI は「init は依存されるものから順に」(CLAUDE.md)。
  design はこの置き場所を決めていない。画面の側の `watch` (`terminal-channel/connect.ts`) は境の向こうから呼ぶので、この問題は無い
- 確かさ: 依存の向きは確かめた。どう解くと何が要るか (後から差し込む口など) は推論
- 放置した場合: 1.6 の実装で、後から device-host を差し込む口か、本体の側の `watch` の移動か、本体の側には `device` を出さないかを、design に無いまま決めることになる。どれにするかを Decision 12 に書き、spec の「plugin-runtime は」を合わせる

### 上限の無い `values` は、`blobRefs` を宣言するだけで、どのプラグインでも使える

- 根拠: `.device()` を書けるかの検査は、`blobRefs` を宣言しているかだけを見る (`client-core/src/plugin/definer/index.ts:498-520`)。宣言に条件は無く、中身を使わないプラグインでも 1 行で宣言できる。
  design の「上限の無い `values` は中身を使うプラグインだけ」は、この宣言で決まる。lint の規則が見るのは `deviceLocal` だけで、`values` を使う箇所には注記を求めない。
  ユーザーが判断する点の 2 は「抜け道は中身を使うプラグインに残る」とするが、「中身を使うプラグイン」になるのに条件が無いことは書いていない
- 確かさ: 確かめた
- 放置した場合: ユーザーは「中身を使わないプラグインは 4 KiB に縛られる」と理解して承認するが、実際には 1 行で外れる。2026-12-27 のユーザーの「プラグインごとの中身の分からない置き場は可能な限り避けたい」に対して、守りの強さを取り違える。
  判断する点の 2 に、この条件が無いことと、`values` の使用が lint の対象外であることを足す

### `drop` が `wanted` から外した後に、進行中の読み直しが古い `wants` で戻しうる

- 根拠: `updateWanted()` は、各プラグインの最後に成功した `wants` の写し (`DevicePartEntry.wants`) の和を `wanted` にする (`client-core/src/blob/workspace-blobs.ts:376-383`)。
  今の `drop` は `staleParts.add(plugin); await refresh()` で、自分の `wants` を作り直し、進行中の読み直しの後に並んでから消す (`:408-412`)。
  design の Decision 9 は、`drop` で消す中身を `wanted` から外すだけにし、自分の `wants` の呼び直しを列を出た後にする。その間、そのプラグインの写しの `wants` は消した中身を含んだまま。
  この時点で走っている読み直し (`refresh` の中で `references.sizes()` か、ほかのプラグインの `wants` を待っているもの) が終わると、`updateWanted()` が古い写しから消した中身を `wanted` に戻す
- 確かさ: 推測 (コードはまだ無い。今の `updateWanted` の作りからの推論)
- 放置した場合: 消したばかりの中身の取り寄せが、次の `wants` の呼び直しまで走る。かたまりの一部を取り直すので、「消した中身を取り直さない」が破れる。従量制の回線で起きうる。
  `drop` で `wanted` から外すときに、そのプラグインの写しの `wants` からも同じ中身を外す、と Decision 9 に書く

### proposal の「前の版の nomie では開けなくなる」は、design と今のコードに合わない

- 根拠: proposal の Impact は「前の版の nomie では開けなくなる」とする。design のユーザーが判断する点の 6 は「前の版の nomie でも、表が 1 つ多い DB はそのまま開ける」とする。
  今の `reconcileFormats` は、`loaded` でない経路では照合する持ち主の記録だけを比べ、記録にあって今の持ち主に無いものを調べない (`client-core/src/db-format.ts:381-415`)。design のほうが正しい
- 確かさ: 確かめた (コードを読んだ。古い版で開くことは走らせていない)
- 放置した場合: ユーザーは、proposal と design で逆の判断の材料を読む

### lint の規則が「含む文の直前」で見るので、1 つのコメントで多くの箇所を覆える

- 根拠: device-local の差分の規則は、`deviceLocal` を使う式を「含む文の直前の行」の注記を求める。
  式の本体だけの arrow 関数 (`start: (ctx, id) => ctx.deviceLocal.update(…)`) は自分の文を持たないので、それを含む文は `return { … }` か、`export const clock = definePlugin(…).device(…)…` の全体になりうる。
  そのとき、文の前の 1 つのコメントが、その中のすべての使用を覆う
- 確かさ: 推測 (規則はまだ無い。「含む文」を一番内側の文と読んだ)
- 放置した場合: ユーザーの言った「使う箇所ごとに注記を求める」が、プラグインごとに 1 つの注記に縮みうる。RuleTester のテストに、1 つの文に 2 つの使用がある場合を足し、期待を決める

### 端末固有の設定のスキーマで `jsonObject` を断るかが決まっていない

- 根拠: device-local の差分は、スキーマを「body のスキーマと同じ書き方」とだけ書く。body では definer が `jsonObject` を断る (`client-core/src/plugin/definer/index.ts:483-484`)。
  `jsonObject` は tsutil の `schema.ts` が export しており (`tsutil/src/json/schema.ts:140`)、使うと鍵の値が形の決まらないオブジェクトになる
- 確かさ: 確かめた (spec の文とコード)
- 放置した場合: 宣言した鍵 1 つが、4 KiB までの中身の分からない置き場になる (`string` の値でも同じことはできるので、効き目は小さい)。断るなら 1.1 で body と同じ検査を使う

### 登録を外したときの予約の片付けが、用意のときの `retain` だけ

- 根拠: firing の spec の「登録を外す」は、外すと予約が口から消えることを求める。design の Decision 6 が書く片付けは、端末の層の用意のときの `FiringPort.retain` だけ。
  PC はトレイに常駐し、端末の層を用意し直さないまま登録を外せる (`terminal.ts` の `remove`)
- 確かさ: 推測 (design の文から。いつ消えるかを spec のシナリオが言っていない)
- 放置した場合: PC で、外したワークスペースのタイマーが、次の起動まで鳴る。鳴っても `settle` を渡す先が無い。`remove` のときにも消す、と 1 行足す

## ユーザーが判断すべきなのに、design に載っていない点

- `apiVersion` を上げるか (上の指摘)。`.device()` の形と `keepAll` の型を変えるので、今の決まりでは上げる。上げると、入れてあるユーザーのプラグインはすべて取り込み直しになる。上げないなら、決まりを破る理由を書く
- 上限の無い `values` は、`blobRefs` の宣言 1 行でどのプラグインでも使えること (上の指摘)。判断する点の 2 の前提が変わる
- 端末固有の DB に限り、architecture.md の「開く経路では内部の持ち主を作らない」を破ること。判断する点の 6 は「登録し直しを避ける」側の得だけを書き、破る判断の理由 (古い表を黙って使わない) との得失を書いていない

## 確かめられなかったこと

- 今、ユーザーの自作のプラグイン (`482f/nomie-plugins` など) に `.device` を自分で書いたものがあるか (リポジトリを見ていない)
- `drop` の後に古い `wants` で `wanted` に戻る順序が、実際の `refreshMs` の間隔で起きるか (コードがまだ無い)
- design が「確かめていない前提」に挙げたもの (QuickJS から JNI で `:ring` の ContentProvider に書けることと、その逆の知らせ、更新の後の予約、Chronometer の逆算がロック画面で進むこと、トレイの Rust の thread から止める窓を出せること、Worker の timer の間引き、web の自動再生、RuleTester と flat config)。実機と実行環境が要る
- 前提の枝 (トレイ・QuickJS の本体・アラームの試作) を入れたときにぶつかる箇所 (tasks 0.0)。枝の design を一部読んだだけで、合わせてはいない
