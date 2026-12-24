# Review

## 結論

直してから進める。次に変える「作り直しの replay」の守りとして入れるのに、区切り (200 件) と waiting の周の繰り返しを壊しても、この検査も既存の関係するテストも通る。
加えて、足したテストの 1 つが既定の時間切れ (5 秒) の境にあって `check` がときどき落ち、環境変数で範囲を広げる使い方 (`CONVERGENCE_STEPS=1000`) は違反が無くても時間切れで落ちる。

## 指摘

以下の変異は、複製 (`/home/user/mut3/nomie`) に 1 つずつ入れて確かめた。

### 作り直しの replay を壊しても、どのテストも落ちない変異が 2 つある (この change の目的の部分)

- 根拠:
  - `client-core/src/plugin-runtime.ts:146` の `i += rebuildBatchSize` を `i += rebuildBatchSize + 1` にする (区切りごとに 1 件を replay しない)。
    `generated-convergence.spec.ts`・`convergence.spec.ts` (ビルトイン)・`table-rebuild`・`plugin-runtime`・`db-format`・`plugin-manager`・`text-search`・`terminal` の spec がすべて通る。
    既定の列の 1 つのプラグインの operation は、測ると tag で 85〜105 件、message で 29〜35 件、user で 23〜39 件 (seed 1〜3) で、200 件に届かない。テスト全体に、200 件を超える作り直しは見当たらない
  - `plugin-runtime.ts:155` の作り直しの中の `while (0 < appliedCount)` を `if` にする (waiting の周を 1 回だけにする)。同じ spec がすべて通る。
    design の「後者は `plugin-runtime.spec.ts` の chain が見る」は受信の側の `retry` の周のことで、作り直しの側の周は chain も見ない (同じ spec が通ることで確かめた)。spec `table-rebuild` の手順 3 (「無くなるまで」) を守るテストは、この範囲に無い
  - design は区切りの方を Risks に「既定ではできない」と書くだけで、proposal の「その前に、結果が崩れたら落ちるようにしておく」と食い違うことを書いていない
- 確かさ: 確かめた (挙げた spec の範囲。全体のテストは走らせていない)
- 放置した場合: 速くする変更でいちばん触る区切りの計算と周の繰り返しを間違えても `check` が通り、投稿や編集の 1 件が抜けたままになるか、waiting のまま次の受信まで残る

### `check` が、時間切れでときどき落ちる

- 根拠: `test/src/helper/generated-convergence.spec.ts:144`「command が allow で拒否されたら飛ばし、ほかの違反が無ければ通る」は、既定の 20 列 × 100 手順を走らせるのに timeout を指定しておらず、vitest の既定の 5000 ms が効く。
  単独で 4.7〜4.9 秒かかる。ほかの spec と並べて走らせると、そのままの条件で 9 回のうち 2 回 (5156 ms、5098 ms)、`SQL_YIELD=1` で 3 回のうち 1 回 (5008 ms) 落ちた (4 コアの環境)。
  `SQL_YIELD=1` で落ちた回は、続く `runSequence` の「同じ seed からは…」も一緒に落ちた (単独では通る。時間切れの後も前の列が動き続け、差し替えた乱数と時計が次のテストに混ざるためと見る。この原因は推測)
- 確かさ: 確かめた (原因の推測を除く)
- 放置した場合: `pnpm run check` が非決定的に落ち、Goals の「ふだんの `check` は決定的なまま」が破れる。`mutate.ts` では、時間切れが「変異を見つけた」に数えられ、生き残りを見落とす

### 環境変数で広げる使い方が、時間切れで使えない

- 根拠: `test/src/client-core/plugin/builtin/generated-convergence.spec.ts:27` の timeout は列の数だけから決まり (`Math.max(60_000, sequenceCount() * 10_000)`)、手順の数を見ない。
  - `CONVERGENCE_STEPS=1000 CONVERGENCE_SEQUENCES=6` の message は、違反が無くても 85 秒で `Test timed out in 60000ms` になった。1 列に約 14〜16 秒かかるので、列の数を増やしても (1 列 10 秒の見積もり) 足りない
  - 縮め方は 1 手順から順に全部の届ける順を試す (`generated-convergence.ts` の `for (let fewer = 1; …)`)。上の区切りの変異を入れて `CONVERGENCE_SEQUENCE_SEED=2 CONVERGENCE_SEQUENCES=1 CONVERGENCE_STEPS=500` で走らせると、1 列の違反を報告するまでに 10 分 17 秒かかった (縮めた結果は 450 手順)。手順の数が増えると、2 乗より速く伸びる
- 確かさ: 確かめた
- 放置した場合: 上の区切りの穴と「割合と数の調整に自信が無い」という点を、design はどちらも「環境変数で広げて探せる」で補っている。その逃げ道が、違反が無いときは偽の失敗、あるときは長い無反応になる

### 報告された環境変数では、同じ違反が出ないことがある

- 根拠: `describeSequenceFailure` (`generated-convergence.ts:272`) が出すのは seed・列の数・手順の数だけで、ランダムな届ける順の数 (`CONVERGENCE_ROUNDS`) を出さない。`SequenceFailure` も持たない。
  message の `edit` が自分の本文を索引に書く変異を入れ、順を 12 通りにして 20 列を試すと、違反の出た 12 列のうち 4 列は、報告された seed と手順の数 (順は既定の 2 通り) では違反が出なかった
  (例: seed 3・30 手順の違反は `random(seed=3)#6` のもの)
- 確かさ: 確かめた
- 放置した場合: spec「違反のあった列の報告」のシナリオ「もう一度作る」が、`CONVERGENCE_ROUNDS` を変えて探したときに成り立たない。報告に順の数を足せば済む

### 途中の状態からの作り直しは、結果をその場で比べておらず、waiting を持つ状態もほとんど通らない

- 根拠: 作り直しの手順 (`generated-convergence.ts:192`) は作り直すだけで、比べるのは全端末の同期の後。その間の受信の `retry` が waiting を適用し直すので、作り直しの誤りが消える。
  - 既定の 20 列で、手順の作り直しは tag 99 回・message 105 回・user 99 回。そのうち端末に waiting があったのは tag 0 回・message 7 回・user 0 回
  - 作り直しの前後で状態とテーブルを比べると、今のコードでは 303 回すべてで同じだった。作り直しの waiting の周を消す変異を入れると、tag で 1 回・message で 5 回 (作り直しの回数に対して) 違った。
    tag のこの違いは、今の検査では見つからない (この変異で落ちるのは message だけ)
- 確かさ: 確かめた
- 放置した場合: design が手順の表で理由にしている「waiting と ignored を持つ途中の状態からの作り直しを確かめる」の、waiting の側はほぼ確かめられない。Goals の「いろいろな状態から確かめる」を、実際より強く読ませる

## ユーザーが判断すべきなのに、design に載っていない点

- `check` の時間が増えること。戻せない判断ではないが、design に増える量が書かれていない (tasks 3.1 で後から測る)。
  この環境では `generated-convergence.spec.ts` のビルトインの側が約 15〜16 秒、helper の側が約 6 秒で、`test` と `test:yield` の両方に入る。手書きの fixture の検査は約 0.6 秒。
  `mutate.ts` は変異ごとにテストの全体を走らせるので、次の change の変異テストにも効く
- 戻せない判断の漏れは見つからなかった (client-core・operation の形式・固定ファイルに差分は無い)

## 確かめられなかったこと

- 全体のテストの時間。`test/src/script/mutate.ts:190` はテスト全体を 60 秒で打ち切り、打ち切りを「見つけた」に数える。増えた時間で、特に `SQL_YIELD=1` の側が 60 秒を超えないかは見ていない
- 「変異を 18 個入れて 16 個を見つけた」と、24 列での割合。18 個の一覧が残っていないので、同じものを試せない。
  proposal の 3 つの変異は試した。どれも自動生成の検査で落ちる。`edit` の本文と waiting の周の 2 つは、手書きの fixture では通る。
  「最後の operation を replay しない」は、今回足した `rebuild` の順があるので、手書きの fixture でも message が落ちる (`rebuild` を足す前の手書きの検査では試していない)
- sqlite-wasm。端末の接続を sqlite-wasm (メモリ) に替えて 4 列だけ走らせ、3 つのプラグインとも違反は無かった。既定の 20 列、ブラウザ、OPFS では確かめていない。design は確認を node:sqlite だけと書いている
- 並べて走らせたうちの 1 回で、`operation-sync` の spec の 1 つ (「許す前に検知して、許す前に外れた ally には…」) が 5010 ms で落ちた。元からの揺れか、増えた CPU の負荷によるものかは分けていない
