# builtin-user Specification

## Purpose

ワークスペースのユーザの一覧 (handle と表示名) を、operation で作る同期されるデータとして持つビルトインプラグイン (`user`) と、ログインの関数。
オフラインの複数端末で同じ handle を登録・変更しても、届く順によらず同じ一覧と表示名になる。

## Requirements

### Requirement: 登録の operation

依存先面の `operation.register(handle, displayName)` は、user の `register` operation を 1 つだけ生成 SHALL する。body は `handle` と `displayName` だけを持つ。
表示名に文字の制限は無く、空文字も受け付ける。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.register('alice', 'Alice')` を呼ぶ
- **THEN** user の `register` の operation が 1 つだけ返り、body は `handle` が `alice`、`displayName` が `Alice` である

#### Scenario: 空の表示名

- **WHEN** ログイン中のユーザが `alice` の端末で `operator.register('alice', '')` を呼び、`core.getUser('alice')` を呼ぶ
- **THEN** 表示名が空文字のユーザが返る

### Requirement: 登録の consume と先勝ち

`register` を consume すると、その handle のユーザが一覧に 1 件 SHALL ある。同じ handle の `register` が複数あれば同じユーザとして 1 件にまとめ、
登録の表示名と登録時刻は、それらのうち (`lamport`, `id`) が最も先の `register` の表示名と作成時刻にする。結果は `register` の届く順によらない。

#### Scenario: 初めての登録

- **WHEN** user `alice` で `register('alice', 'Alice')` を consume する
- **THEN** 一覧に handle が `alice`、表示名が `Alice`、登録時刻がその operation の作成時刻のユーザが 1 件だけある

#### Scenario: 同じ handle の並行な登録

- **WHEN** 端末 A が `register('alice', 'Alice')` を、同期していない端末 B が `register('alice', 'アリス')` を出し、互いに受信する
- **THEN** 両方の端末で、一覧の `alice` は 1 件だけで、表示名は 2 つの `register` のうち (`lamport`, `id`) が先の方の表示名である

#### Scenario: 届く順によらない登録

- **WHEN** 同じ handle の 2 つの `register` を、ある端末では先の方から、別の端末では後の方から受信する
- **THEN** どちらの端末でも同じ表示名と登録時刻になる

### Requirement: 表示名の変更

依存先面の `operation.rename(handle, displayName)` は、user の `rename` operation を 1 つだけ生成 SHALL する。body は `handle` と `displayName` だけを持つ。
ユーザの表示名は、その handle の `rename` があれば (`lamport`, `id`) が最も後の `rename` の表示名、無ければ登録の表示名にする。`rename` は `register` の (`lamport`, `id`) によらず登録の表示名に勝つ。

#### Scenario: 変更した表示名

- **WHEN** 登録済みの `alice` について `rename('alice', 'Alice A.')` を consume する
- **THEN** `alice` の表示名は `Alice A.` になり、登録時刻は変わらない

#### Scenario: 並行な変更

- **WHEN** 2 つの端末が同期していない間に、それぞれ `alice` の `rename` を出し、互いに受信する
- **THEN** 両方の端末で、表示名は 2 つの `rename` のうち (`lamport`, `id`) が後の方の表示名である

#### Scenario: 変更のあとに届いた後の登録

- **WHEN** `alice` の表示名を `rename` で変えたあとで、それより (`lamport`, `id`) が後の `alice` の `register` (長くオフラインだった端末の再登録) を受信する
- **THEN** 表示名は `rename` の表示名のままである

### Requirement: 登録より先に届いた変更

`rename` は、その handle の `register` が手元に無ければ適用せずに待 SHALL つ (受信した operation は waiting になる)。`register` が届いたあとの再試行で適用する。

#### Scenario: 登録より先の受信

- **WHEN** `alice` の `register` より先に、`alice` の `rename` を受信し、そのあとで `register` を受信する
- **THEN** `rename` は初めは waiting で、`register` の適用のあとで applied になり、表示名は `rename` の表示名である

#### Scenario: 登録していない handle の変更の判定

- **WHEN** ログイン中のユーザが `alice` で、`alice` が一覧に無い端末で `can.rename('alice', 'Alice')` を呼ぶ
- **THEN** 偽になる

### Requirement: 本人だけの許可

`register` と `rename` は、body の `handle` が handle の規則 (current-user) に合い、かつ operation の user が `handle` と等しいときだけ許可 SHALL する。
user が null の operation は許可しない。受信した operation は ignored になり、手元の operator は拒否で reject する。

#### Scenario: 他のユーザの登録の受信

- **WHEN** user `bob` が出した `register('alice', 'Alice')` の operation を受信する
- **THEN** その operation は ignored になり、一覧に `alice` はできない

#### Scenario: 他のユーザの変更の受信

- **WHEN** 登録済みの `alice` について、user `bob` が出した `rename('alice', 'Bob')` の operation を受信する
- **THEN** その operation は ignored になり、`alice` の表示名は変わらない

#### Scenario: 規則に合わない handle の受信

- **WHEN** user も body の `handle` も `Alice` の `register` の operation を受信する
- **THEN** その operation は ignored になる

#### Scenario: 手元の拒否

- **WHEN** ログイン中のユーザが `bob` の端末で `operator.register('alice', 'Alice')` を呼ぶ
- **THEN** 拒否であることが分かるエラーで reject し、ログにも一覧にも何も残らない

#### Scenario: ログインしていない登録

- **WHEN** ログイン中のユーザが null の端末で `can.register('alice', 'Alice')` を呼ぶ
- **THEN** 偽になる

### Requirement: ユーザの読み取り

core は、handle で 1 件のユーザを返す関数と、一覧のすべてのユーザを返す関数を持 SHALL つ。ユーザは handle・表示名・登録時刻を持つ。
1 件の関数は、一覧に無い handle なら null を返す。一覧は handle の順 (文字列の昇順) で返す。

#### Scenario: 1 件の読み取り

- **WHEN** `register('alice', 'Alice')` を consume したあとで、`core.getUser('alice')` と `core.getUser('bob')` を呼ぶ
- **THEN** 前者は handle が `alice`、表示名が `Alice` のユーザを、後者は null を返す

#### Scenario: 一覧の順

- **WHEN** `carol`、`alice`、`bob` の順に登録し、`core.getUsers()` を呼ぶ
- **THEN** `alice`、`bob`、`carol` の順に返る

### Requirement: ログイン

client-core は、ログイン中のユーザの部品と、user の `getUser` と、user を指定して `register` を記録する口を受け取り、handle (と、新しく登録するときの表示名) でログインする関数を持 SHALL つ。
handle が規則に合わなければ何も変えずに reject する。合えば、一覧に無いときは、その handle を user にした `register` を記録してから、ログイン中のユーザをその handle にする。一覧にあれば、すぐにその handle にする。
`register` の記録が終わるまで、ログイン中のユーザは変えない。

#### Scenario: 新しいユーザのログイン

- **WHEN** 一覧に無い `alice` について、表示名 `Alice` でログインする
- **THEN** ログイン中のユーザは `alice` になり、user `alice` の `register('alice', 'Alice')` が 1 つ記録され、一覧に `alice` がある

#### Scenario: 登録済みのユーザのログイン

- **WHEN** 一覧にある `alice` について、別の表示名でログインする
- **THEN** ログイン中のユーザは `alice` になり、operation は記録されず、表示名は変わらない

#### Scenario: 規則に合わない handle のログイン

- **WHEN** ログイン中のユーザが `bob` の端末で、`Alice` でログインする
- **THEN** reject し、ログイン中のユーザは `bob` のままで、operation は記録されない

#### Scenario: 登録に失敗したログイン

- **WHEN** ログイン中のユーザが `bob` の端末で、一覧に無い `alice` でログインし、`register` の記録が失敗する
- **THEN** reject し、ログイン中のユーザは `bob` のままで、変化の event は出ない

#### Scenario: 登録の途中に呼んだ operator

- **WHEN** ログイン中のユーザが `bob` の端末で、記録の列を外から与えた Promise で塞いでから、一覧に無い `alice` でログインし、続けて tag の operator を呼び、その後で Promise を解決する
- **THEN** ログイン中のユーザは `alice` になり、tag の operation の `user` は `bob` である

### Requirement: 形式と収束の固定

user は、形式の固定ファイル (`user/format.json`) と収束の固定ファイル (`user/convergence.json`) を持ち、収束のテストの fixture を持 SHALL つ。
fixture は、同じ handle の並行な登録、並行な変更、変更のあとの後の登録を含む。

#### Scenario: user の形式の固定ファイル

- **WHEN** user の形式の固定ファイルを読む
- **THEN** `register` と `rename` の版 1 の body のスキーマと、user のテーブル定義がある

#### Scenario: user の収束のテスト

- **WHEN** user の fixture を収束のテストで検査する
- **THEN** 違反が無く、逆順やランダムな順では `register` より先に届いた `rename` が waiting から applied になる
