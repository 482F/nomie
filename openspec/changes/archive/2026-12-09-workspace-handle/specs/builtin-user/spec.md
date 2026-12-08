# Spec Delta

## MODIFIED Requirements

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
