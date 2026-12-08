# current-user Specification

## Purpose

ワークスペースごとに、その端末でログイン中のユーザ (handle か null) を持ち、変化を画面に依存せずに知らせる。
手元で作る operation の user と許可の判定は、operator や `can` を呼んだ時点のこの値を使う (ログインの `register` だけは、ログインする handle を指定して記録する)。
operation のログは記録に付ける user を同じ規則で検査するので、手元で作る operation の user は、どちらの場合も「null か規則に合う handle」になる。

## Requirements

### Requirement: handle の規則

ユーザの handle は、正規表現 `^[a-z0-9][a-z0-9_-]{0,31}$` に合う文字列 SHALL である (ASCII の小文字・数字で始まり、小文字・数字・`_`・`-` が続く、1 文字以上 32 文字以下)。
client-core は、文字列が規則に合うかを返す関数を公開する。大文字を小文字に変えるなどの正規化はせず、合わない文字列は合わないとする。

#### Scenario: 規則に合う handle

- **WHEN** `alice`、`a`、`bob_2`、`x-y`、`0`、32 文字の `a` の並びを検査する
- **THEN** どれも規則に合う

#### Scenario: 規則に合わない handle

- **WHEN** 空文字、`Alice`、`_alice`、`-alice`、33 文字の `a` の並び、`ありす`、`a b`、`@alice` を検査する
- **THEN** どれも規則に合わない

### Requirement: ログイン中のユーザの取得と設定

ワークスペースの DI スコープは、ログイン中のユーザを持つ部品を 1 つ持 SHALL つ。部品は今の値 (handle か null) を返し、値を handle か null に設定できる。
null はログインしていないこと (ログアウト) を表す。初期値は部品を用意するときに渡せ、渡さなければ null である。値はワークスペース DB に保存しない。

#### Scenario: 初期値を渡さない

- **WHEN** 初期値を渡さずに部品を用意し、今の値を読む
- **THEN** null である

#### Scenario: 初期値を渡す

- **WHEN** 初期値 `alice` を渡して部品を用意し、今の値を読む
- **THEN** `alice` である

#### Scenario: 切り替えとログアウト

- **WHEN** 値を `alice` に設定し、次に `bob`、次に null に設定する
- **THEN** 設定のたびに、今の値は `alice`、`bob`、null になる

#### Scenario: スコープごとに別の値

- **WHEN** 2 つの端末 (別の DI スコープ) を用意し、一方の値だけを `alice` に設定する
- **THEN** もう一方の値は null のままである

### Requirement: 規則に合わない handle の拒否

部品は、handle の規則に合わない値の設定を例外で拒 SHALL む。拒否したとき、今の値は変わらず、変化の event も出さない。
規則に合わない初期値を渡すと、部品の用意が失敗する。

#### Scenario: 規則に合わない値の設定

- **WHEN** 値が `alice` の部品に `Alice` を設定する
- **THEN** 例外になり、今の値は `alice` のままで、変化の event は出ない

#### Scenario: 規則に合わない初期値

- **WHEN** 初期値 `Alice` を渡して部品を用意する
- **THEN** 用意が失敗する

### Requirement: ログイン中のユーザの変化の event

部品は、今の値が変わったときに、新しい値と前の値を持つ変化の event を出 SHALL す。今と同じ値を設定したときは出さない。
リスナは登録した側が明示的に外せる。

#### Scenario: 値が変わる

- **WHEN** 値が null の部品に変化のリスナを登録し、`alice` を設定する
- **THEN** 新しい値が `alice`、前の値が null の event が 1 回だけ届く

#### Scenario: 同じ値の設定

- **WHEN** 値が `alice` の部品に変化のリスナを登録し、`alice` を設定する
- **THEN** event は届かない

#### Scenario: リスナを外す

- **WHEN** 変化のリスナを登録して外し、値を変える
- **THEN** event は届かない

### Requirement: 操作できるかの判定に使うユーザ

公開面の `can` は、呼んだ時点のログイン中のユーザの値で allow を評価 SHALL する (operation-permission の「操作できるかの判定」の「現在のユーザ」)。

#### Scenario: 切り替えたあとの判定

- **WHEN** user `alice` が作った item について、ログイン中のユーザを `alice` にして `can.addNote(itemId, 'text')` を呼び、`bob` に切り替えてもう一度呼ぶ
- **THEN** 1 回目は真、2 回目は偽になる
