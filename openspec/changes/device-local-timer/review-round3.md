# Review

## 結論

直してから進める。`drop` の直し方 (Decision 9) は、今のコードが守っている「消した中身を取り直さない」を壊す。`reads`・`firings` が書けないこと、`actions` を呼べないことを「型で渡さない」で守るとあるが、`.device()` が 1 つのクロージャで全部を返す形では、その型を置けない。
`clock` の重なった `addTimer` は届いた順で決めるので、端末ごとに作った user が分かれる。どれも実装の途中で、design に無い判断が要る。ユーザーが判断する点の 6 に書いた「前の版では開けない」は、今のコードの振る舞いと違う。

## 指摘

### `drop` が `wants` を作り直さずに中身を消すので、消した中身をまた取りにいく

- 根拠: 今の `client-core/src/blob/workspace-blobs.ts:409-412` の `drop` は、`// 消した中身を取り直さないように、頼んだプラグインの一覧を先に作り直す` として、`staleParts.add(plugin); await refresh()` で `wants` を作り直し、`updateWanted()` で取り寄せの `wanted` を直してから `current.remove(...)` で消す。
  design の Decision 9 (design.md:178) と plugin の spec の差分は、`drop` を「`wants` を呼び直す印を付けるだけで、呼び直しは今の呼び出しが列を出た後」に変える。こうすると、消してから `wants` を作り直すまでの間、取り寄せの `wanted` には消した中身が残る。
  `test/src/client-core/blob/blob-sync.spec.ts:791-809` の「取っている途中の中身を消すと…」は、`evict` が返った直後に `status` が `notRequested` で、取れた分が 0 であることを求める
- 確かさ: 今のコードの順序は確かめた。既存のテストが落ちること、消した後に取り寄せが始まることは推論 (走らせていない)
- 放置した場合: 1.5 の実装で blob-sync のテストが落ち、`drop` の中で `wanted` から消した中身を先に外すなど、design に無い判断を実装の途中で入れることになる。従量制の回線で、消したばかりの中身を取り直しうる。Decision 9 に「`drop` は、`wants` を呼び直す前に、消す中身を `wanted` から外す」などを書く

### 「型で渡さない」とした守り (`reads` は書けない、`firings` は `actions` を呼べない) を置けない

- 根拠: plugin の spec の差分では、`.device(関数)` の関数が `core` と `deviceLocal` を受け取り、`actions`・`reads`・`firings`・`settle` を 1 つのオブジェクトで返す。
  そのため `reads` と `firings` は、外側で受け取った `deviceLocal` (`set`・`update` を持つ) と、同じクロージャの `actions` を参照できる。型で外せるのは引数だけで、捕まえた変数は外せない。
  design.md:200 は「`reads` は…`deviceLocal` の書き込みは型の上で渡さない」、design.md:177 は「型の上で `firings` の context に `actions` を渡さない」とするが、`reads` と `firings` が context を受け取る形はどの spec にも無い。
  `settle` も列の中で動くので、`settle` から `actions` を呼んでも同じことが起きる
- 確かさ: spec の形からの推論 (コードはまだ無い)
- 放置した場合: `reads` の中で書くと、change-notification が避けたかった、書く → `deviceLocalChanged` → `watch` で読み直す → 書く、の繰り返しになる。`firings`・`settle` から列を通る `actions` を呼ぶと止まる。
  守るには、`reads`・`firings` を、読むだけの context を引数で受け取る関数にして外側の context を渡さない形にするか、列の中で今どの関数が動いているかを本体が持ち、実行時に断るかのどちらかが要る。どちらにするかを design に書く

### `settle` を出来事なしで呼ぶかが決まっておらず、どちらを選んでも spec か止まらないことのどちらかが崩れる

- 根拠: clock-timer の spec の「ほかの端末で定義を消す」は、同期した後に `runs` からその走りが消えることを求める。その時点では出来事も action も無い。design.md:186 は、消すのを「次の action か `settle` のとき」とする。
  `settle` を出来事が空のときにも呼ぶなら、`settle` が書く → `deviceLocalChanged` → 写しをやり直す → `settle` …、と回りうる。`deviceLocalChanged` を値が変わらない書き込みでも出すかは、どこにも書かれていない。
  今の `blob/device-values.ts` の `set` は、値が同じでも必ず `onChanged()` を呼ぶ。design は `firings` についてはこの繰り返しを理由に「書かない」と決めたが、`settle` については決めていない
- 確かさ: spec と design の文からの推論。`device-values.ts` の振る舞いは確かめた
- 放置した場合: 4.2 で、spec が通らないか、写しが止まらずに回り続ける。「値の変わらない `set`・`update` は `deviceLocalChanged` を出さない」か「`settle` は出来事があるときだけ呼び、定義の消えた走りは別の手段で片付ける」のどちらかを決めて書く

### 同じ ID の `addTimer` を届いた順で決めるので、端末ごとに状態が分かれる

- 根拠: design.md:170 は「同じ ID の `addTimer` が 2 つ届いたら、後に届いたものは consumer が何もしない」とする。片方が手元で作られ、もう片方が後から届く場合を考える。2 つの端末で届く順が逆になり、残る名前・長さ・`created_by` が端末ごとに分かれる。
  `created_by` は `updateTimer`・`removeTimer` の allow が読むので、同じ operation が片方では applied、片方では ignored になる。
  message は同じ問題を、(lamport, id) で前のものを残し、前のものが後から届いたら `RebuildRequiredError` で作り直すことで解いている (`client-core/src/plugin/builtin/message/index.ts:219-234`。注記は「投稿者は allow が読む」)。architecture.md の「届いた順に適用し、並べ替えない」の下で収束させる決まりの例でもある
- 確かさ: 既存の解き方は確かめた。分かれることは推論。fixture の `forge` を使えば再現できるはず
- 放置した場合: 誤りか不正な端末が ID を重ねると、収束しない。今の commands が重なる ID を作らなければ、収束のテストも見逃す。Decision 8 を message の `post` と同じ規則 (先勝ちと作り直し) に直し、`addTimer` の (lamport, id) の列を足す

### ユーザーが判断する点の 6 の「前の版では開けない」は、今のコードでは起きない

- 根拠: `client-core/src/db-format.ts:381-415`。`loaded` でない経路 (端末固有の DB の `open`) は、照合する持ち主 (`compared`) の記録だけを比べる。記録にあって今の持ち主に無いものを調べるのは `loaded` の経路だけで、しかもプラグインと提供者に限る (`:420-426`)。
  そのため今の nomie は、`device_settings` の記録と表が増えた端末固有の DB を、違いなく開く (増えた表を使わないだけ)。
  db-format の spec の差分の「記録にあって今の内部の持ち主に無いものは違いとする」は、この change で足す新しい検査で、この change より後の版にしか効かない。tasks の 1.2 にもこの検査は無い
- 確かさ: 確かめた (コードを読んだ。古い版で開くことは走らせていない)
- 放置した場合: ユーザーは、実際には起きない「戻すと登録し直し」を判断の材料にする。判断する点の 6 と Risks の「前の版に戻すと開けない」を直す。逆向きの検査は 1.2 に足す

### change-notification の差分が「取り直しの依存」と「実行中の変化」を変えず、MODIFIED で既存のシナリオを 1 つ落とす

- 根拠: `openspec/specs/change-notification/spec.md` の「取り直しの依存」は、依存を core で読んだプラグインと推移的な依存先だけとし、「依存を含まない `changed` では実行し直さない」とする。「実行中の変化」も `changed` だけを見る。
  design の Decision 12 は、`device` の関数を呼んだら `deviceLocalChanged` でも読み直すとするが、差分は「読む関数の取り直し」だけを MODIFIED にしている。
  その MODIFIED は、今の要件の Scenario「追跡用の面の core の型」(`spec.md:89-92`) を含まないので、archive するとそのシナリオが消える
- 確かさ: 確かめた
- 放置した場合: archive の後の spec は「`deviceLocalChanged` では読み直さない」と読める。実行中に `deviceLocalChanged` が来た結果を捨てるかも決まらない。2 つの要件を MODIFIED に加え、落ちたシナリオを戻す

### 写しの 1 回 (peek → settle → ack → firings → replace) が並んで走ったときの順が決まっていない

- 根拠: firing の spec と design の Decision 6 は、写しのきっかけを 4 つ挙げる (作ったとき・`changed`・`deviceLocalChanged`・口の知らせ)。Decision 9 で列に通すのは端末の部分の関数の呼び出しだけで、写しの 1 回の全体は列に入らない。
  2 回の写しが重なると、古い `firings()` の結果の `replace` が、新しい結果の `replace` より後に口に届きうる。口の `replace` は Android では ContentProvider、PC では Rust への非同期の呼び出し。
  「前に渡した一覧と同じなら渡さない」の比べる相手も、どの回のものかが決まらない
- 確かさ: 推論
- 放置した場合: 始めたばかりのタイマーの予約が、古い一覧で消える。次のきっかけまで鳴らない。scope ごとに写しを 1 本の列に通す (重なったきっかけは 1 回にまとめる)、と 1 行書けば足りる

### Android で `:ring` から本体へ「出来事を溜めた」を知らせる道が、確かめていない前提に無い

- 根拠: design.md:138 は「`:ring` のプロセスが `notifyChange` を出し、本体の側の JNI がそれを受ける」とする。design の「確かめていない前提」と tasks 0.1 が確かめるのは、QuickJS の本体から JNI で ContentProvider に書く向きだけ。
  ContentObserver をどのスレッドで受けて QuickJS の本体へ届けるか、という逆の向きは挙がっていない
- 確かさ: 確かめた (design と tasks の文)。届けられるかどうかは確かめていない
- 放置した場合: 届けられなくても、開くときの `peek` で拾えるので壊れはしない。ただし、本体が開いている間に通知から止めたタイマーが、次のきっかけまで画面で動いたままになる。0.1 に逆の向きも足す

### 4 KiB で入る走りの数の見積もりが、2 倍以上ずれている

- 根拠: design の Risks は「タイマーの走りは 1 件 40 バイトほどで、100 件近くまで入る」とする。スキーマはキーを省略できない (`tsutil/src/json/schema.ts` の先頭の注記) ので、1 件は `{"id":"<ID>","endsAt":<13 桁>,"pausedRemainingMs":null,"missedAt":null}` になる。
  ID を message と同じ uuidv7 (36 文字) にすると約 110 バイトで、入るのは 37 件ほど
- 確かさ: 数えた (ID の形式は design に無いので、uuidv7 は仮定)
- 放置した場合: 上限の値は戻せる判断だが、アラームの端末ごとの設定を同じ上限に入れられるかの見積もり (Risks) が甘くなる。また、上限を超えると `start` が `DeviceLocalTooLargeError` で失敗するのに、画面でどう出すかが書かれていない

### lint の規則は、`deviceLocal` を関数の引数として渡すことを見逃す

- 根拠: device-local の spec の規則が見るのは、`deviceLocal` に対するメンバー呼び出しと、別の名前に移す式 (`const x = …`・`{ deviceLocal: x }`) だけ。
  `helper(deviceLocal)` のように渡すことは「移す式」に入らない。design.md の Decision 4 は「移すことそのものはエラーになる」とするが、引数として渡す場合は対象外になる。渡した先の `local.get(…)` も、名前が違うので見ない
- 確かさ: spec の文から
- 放置した場合: 注記の要らない抜け道が 1 つ残る。引数の位置の `deviceLocal` も「移す」に含める

## ユーザーが判断すべきなのに、design に載っていない点

- 載っている点の 6 の中身が違う (上の指摘)。今の nomie は、`device_settings` を足した端末固有の DB を開ける。戻すときに登録し直しは要らない。判断の材料を直してから見せる

## 確かめられなかったこと

- blob-sync の「取っている途中の中身を消す」のテストが、`drop` の後に `wants` を作り直す形で本当に落ちるか (走らせていない)
- 口の `replace` を呼んだ順に、Android の ContentProvider と PC の Rust の側が反映するか
- design が「確かめていない前提」に挙げたもの (QuickJS から JNI で `:ring` に書けること、更新の後の予約、Chronometer の逆算がロック画面で進むこと、トレイの Rust の thread から止める窓を出せること、Worker の timer の間引き、web の自動再生、RuleTester と flat config)。実機と実行環境が要る
- タイマーの ID の形式 (design に無い)。上限の見積もりは uuidv7 と仮定した
