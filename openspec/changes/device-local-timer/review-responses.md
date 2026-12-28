# 点検への対応

点検は 4 回。各回の全文は review-round1〜4.md (review.md は 4 回目と同じ)。

## 1 回目
- Tauri でユーザーのプラグインを読まない → タイマーをビルトイン `clock` に (ユーザーが判断する点の 1)
- 生の `values` を外すと「選んだものだけ置く」が書けない → `values` は中身を使うプラグインに残す (判断する点の 2)
- `keepAll` の内部の口・lint の効く先 → `values` を残したので不要に
- 端末の部分が中身の DB に縛られる → `device/device-host.ts` に移す (Decision 6)
- 出来事を id だけで照らす → `(id, at)` で照らし、口が覚えて二度鳴らさない、出来事を本体に知らせる (Decision 6)
- `runs` の読み書きが不可分でない → `update` と、プラグインごとの 1 本の列 (Decision 1・9)
- 外したら消すが働かない → 判断する点の 3 に書いた
- PC の retain がほかのデータのフォルダを消す → scope にデータのフォルダを入れた
- lint を宣言の箇所にした → ユーザーの言葉どおり使う箇所に (Decision 4)
- `apiVersion` → 4 回目で上げると決めた
- Android の予約し直し → 更新・時計・タイムゾーンも
- `blobRefs` の検査の時機 → 型で検査し、型を外したら端末の部分だけを使わない
- tasks → 0 で前提を先に確かめる

## 2 回目
- `runs` の形がスキーマで書けない → 配列と nullable に (Decision 10)
- 追跡用の面に書く関数 → `reads` を分けて出す、change-notification の差分 (Decision 12)
- 列の中の `drop` → `wants` の呼び直しを列の外に (Decision 9)
- `clock` の表に消した印と後勝ち → `deleted` と (lamport, ID) (Decision 8)
- 接頭辞で置く → 新しい表 `device_settings` に (判断する点の 6)
- drain の後に止まると出来事が消える → peek と ack に分けた
- 手本に eslint が無い → 判断する点の 7 に書いた
- 前提の枝が入っていない → tasks 0.0
- web の自動再生 → 前提と 3.2 に
- 64 件を超えたとき・`update` の `fn` → 近い 64 件、同期の関数に限る

## 3 回目
- `drop` の後に消した中身を取り直す → `wanted` から先に外す (Decision 9)
- 「型で渡さない」を置けない → 外側は `core` だけ、関数ごとの context、終わった後の context を断る (Decision 6)
- `settle` を出来事なしで呼ぶか → 出来事があるときだけ。値の変わらない書き込みは知らせない
- 同じ ID の `addTimer` → (lamport, ID) の先勝ちと作り直し (message と同じ)
- 判断する点の 6 の「前の版では開けない」は誤り → 直した (前の版でも開ける)
- change-notification の差分が足りない → 「取り直しの依存」「実行中の変化」も MODIFIED に、落ちたシナリオを戻した
- 写しが重なる → scope ごとの列とまとめ
- `:ring` から本体への知らせ → 前提と 0.1 に
- 4 KiB の見積もり → 1 件 110 バイト、37 件ほどに直した
- lint の引数渡し → 対象に

## 4 回目 (この対応の後は読ませ直していない)
- 開く経路で作る例外が広すぎ、残す要件と architecture.md と食い違う → `device_settings` の表も記録も無いときだけに狭め、db-format の 2 つの要件も MODIFIED に、architecture.md は 5.4 で直す
- `apiVersion` → 2 に上げる (判断する点の 9)
- 本体の側の `watch` に `device` を足すと依存が逆 → 画面の側の `watch` だけに出す (Decision 12)
- `values` は `blobRefs` の 1 行で使える → 判断する点の 2 に書いた
- `drop` の後の古い `wants` の写し → 写しからも外す (Decision 9)
- proposal の「前の版では開けない」→ 直した
- lint の 1 つのコメントで多くの箇所 → 次の 1 行だけを覆う
- `jsonObject` → 断る
- 登録を外したときの予約 → `remove` のときにも消す

## 2026-12-28 16:02 JST のユーザーの答えを受けて
- 1: タイマーをユーザーのプラグイン `f482.clock` に。Tauri でユーザーのプラグインを読む change の後に作る
- 2: 「何故 4KiB に収まらないのか」→ `values` を無くし、中身の選択の口 `blobChoices` (鍵は自分の使う中身の番号、値は 3 つ) に替えた。今の `keepAll` の値は捨てる
- 3: 消す側の仕組みはこの change に入れ、外す操作は別の change に
- eslint を `482f/nomie-plugins` にも入れる (タイマーが nomie の外に出たため)

## 5 回目 (review-round5.md) と、2026-12-28 16:08 JST のユーザーの認識を受けて
- ユーザー: 曲の取る・取らないは端末に持たず、「選んで取得」「プレイリストを全部取得」の UI で、取得済みなら再生・無ければ飛ばす、で済む認識
- コードで確かめた: 手元の中身が自動で消えるのは使う record が無い状態が 7 日続いたときだけ。中身ごとの選択が要るのは「自動ですべて取る」設定で消したものを取り直さないためと、頼んだ取り寄せを閉じても続けるためだけ
- → `blobChoices` をやめ、中身ごとの選択を端末に持たない (Decision 13 を書き直し)。5 回目の指摘の 1〜3・7 (blobChoices の形) は無くなった
- タイマーの capability をこの change から外し、下書き clock-timer-draft.md に (5 回目の 4)
- Android と PC の鳴らす土台を後の change に (5 回目の 5・6)。下書き firing-native-draft.md
- 例外の印 `addableOnOpen` (5 回目の 8)、ContentProvider は exported=false (5 回目の 10)、lint の context のシナリオ (5 回目の 9)
- この対応の後は読ませ直していない

## 2026-12-28 16:17 JST
- ユーザー「容量の制限は撤廃してしまっても良いような気がしてます」→ 大きさの上限を外した。歯止めは固定の鍵・スキーマ・注記・画面の大きさ

## 2026-12-28 16:19 JST
- ユーザーがタイマーの名前 f482.clock と operation の形 (追加・変更・削除) を承認。ユーザーが判断する点はすべて決まった
