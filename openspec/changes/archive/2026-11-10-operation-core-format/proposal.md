# Proposal

## Why

operation の付帯情報は `id` `lamport` `actor` `seq` だけで、ログは決まった列しか持たない。後から項目を足すと、古い端末は知らない項目を落として中継し、
後から本物が届いても同じ id なので捨てられる。message ([3]) の operation が溜まる前に、user と type ごとの版を付帯情報に入れ、
コアの形式 (付帯情報の項目、外枠と c2c のメッセージの形) に版を持たせて、版の違う端末と黙って混ざらないようにする。
あわせて、受信した値を型のとおりと信じている箇所 (外枠を検査せず、不正な 1 件で受信分の全件がロールバックされる) と、
規約だけで守っている箇所 (ログを書く関数がどこからでも呼べる、同じ名前のプラグインを黙って上書きする) を、検査で守る形にする。

## What Changes

- **BREAKING** operation の付帯情報に `version` (type ごとの版) と `user` (文字列か null) を足す。ログの列も足す。
  `version` は記録するときに、読み込んだプラグインのスキーマの版を付ける。`user` はアプリが渡す関数から得て、渡さなければ null
- **BREAKING** consumer の第 1 引数を `{ id, lamport, actor, user, time }` にする。`time` は id (UUIDv7) の先頭 48 bit から導いた作成時刻 (ミリ秒)
- consume の前に版を見る。読み込んだスキーマより新しい版と、知らない type の operation は、新しすぎることが分かるエラーで失敗させ、未適用で残す
  (ログには残すので、他の端末へは中継される)。古い版は、upcaster を作るまでエラーにする
- **BREAKING** c2c のすべてのメッセージを、最上位に `version` (コアの形式の版) を持つオブジェクトにする。版が完全に一致しない ally とは同期せず、
  `incompatibleAlly` を出す。取り寄せの要求の summary は、通信では `{ plugin, actor, seq }` の配列で表す
- 外枠と c2c のメッセージを、change `operation-body-schema` の DSL で書いたスキーマで検査する。
  受信した operation は 1 件ずつ検査し (id は UUIDv7 の形で version の桁が 7、`seq` `lamport` `version` は 1 以上)、不正なものは記録せずに捨てて event を出す
- DSL に、コア専用の型 (JSON の値だけからなるオブジェクト。中身は検査しない) を足す。外枠の body の位置に使い、プラグインの body には使えない
- 外枠と c2c のメッセージのスキーマを、コアの版ごとに固定ファイルに残し、形式の検査 (m2) で変化を落とす
- ログを書く関数 (記録と適用済みにすること) を、runtime だけが 1 回取り出せる形にする。
  受信した operation の (`plugin`, `actor`, `seq`) が別の operation と重なったら、記録せずに event を出す
- 同じ名前で別のプラグインを取得しようとしたら、上書きせずにエラーにする

## backlog との対応

`document/backlog.md` の「[1] operation の形式」の 2 つ目の change。1 つ目 (`operation-body-schema`) が扱わない残りの項目
(付帯情報の user と版、新しすぎる版の検査、コアの形式の版、受信した operation の外枠の検査、ログを書く関数の非公開と登録の検査) をすべて扱う。
[1] の項目のうち「最初に版を上げるときまで後回しにできるもの」(upcaster、版ごとの consumer、m3、コアの版を上げるときのログの変換) は扱わない。

[1] の未決事項は explore で決め、決定と理由は `document/architecture.md` の「operation の形式の版」「operation の識別と冪等性」
「ユーザとログイン」「consume の失敗の扱い」「プラグインは信頼するコードとし、規約は仕組みで守る」にある。

この change の起票で、あわせて次のことを決めた。

- ログインを作るまでの user の値: user の型を文字列か null にし、アプリが関数を渡さなければ null を付ける。
  [3] の未決事項 (ログイン前の操作などの user を null にするか system にするか) は、型がどちらも受けるので [3] で決める
  (architecture.md の「ユーザとログイン」、backlog.md の [3])
- 版の位置: 版はメッセージの最上位の `version` に置き、この位置だけは版をまたいで変えない (architecture.md の「operation の形式の版」)
- summary の通信での表し方 (DSL に map が無い): 配列にする。DSL の型は増やさない (design.md)
- コアの固定ファイルの置き場所と名前 (design.md)

## Capabilities

### New Capabilities

なし

### Modified Capabilities

- `operation-log`: 付帯情報に `version` と `user` が加わる。受信した operation の外枠の検査、(`plugin`, `actor`, `seq`) の重なりの event、ログを書く関数の取り出しを足す
- `operation-sync`: c2c のメッセージにコアの形式の版が載り、版の違う ally と同期しない。メッセージの検査を足す
- `plugin`: consumer の付帯情報に `user` と `time` が加わり、consume の前に版を見る。同じ名前のプラグインの取得をエラーにする。付帯情報の補完の候補が増える
- `body-schema`: コア専用の型を足す (change `operation-body-schema` で作る capability)
- `format-lock`: コアの形式の固定を足す (change `operation-body-schema` で作る capability)

## Impact

- 前提: change `operation-body-schema` を実装・archive した後に実装する (DSL、m1、m2、`.schema`、`Plugin` の `schema` を使う)
- tsutil: `src/id/uuidv7.ts` に、UUIDv7 の形の判定と時刻の取り出しを足す。`src/json/` の DSL にコア専用の型を足す
- client-core: `plugin/type.ts` (付帯情報の型)、`operation-log.ts` (列、記録、外枠の検査、書き口の取り出し)、`plugin-runtime.ts` (版と user の付与、受信の検査と event)、
  `operation-sync.ts` (版の照合、メッセージの検査、summary の変換)、`communicator/interface.ts` (メッセージの型をスキーマから導く)、
  `plugin/definer/index.ts` (付帯情報と版の検査)、`plugin-manager.ts` (同じ名前の検出)。コアの形式を書く新しいモジュールと固定ファイル
- test: 既存のテストが作る受信用の operation に `version` と `user` を足す。テスト用の probe でコアの版の違う ally を模す
- 互換性: c2c のメッセージとログの形が変わるので、この change より前の端末とは同期しない (版が無いので、版の違う ally として扱う)。
  永続化した DB はまだ無いので、ログの移行は作らない
