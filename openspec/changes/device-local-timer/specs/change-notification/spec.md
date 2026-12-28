## MODIFIED Requirements

### Requirement: 読む関数の取り直し

plugin-runtime は、読み込んだプラグインと、読む関数と、結果と例外の受け取り手をとる `watch` を持 SHALL つ。
`watch` は読む関数をすぐに 1 回実行し、結果を受け取り手に渡す。読む関数は追跡用の面を受け取り、その面はプラグインのキーごとに `core` だけを持つ。画面の側 (端末の層の通り道の向こう) の `watch` の追跡用の面は、加えて端末の部分の読むだけの関数 `device` (`reads`。書いていなければ空) を持つ。
追跡用の面の core の関数は、公開面の core と同じく、1 回の呼び出しごとに operation の記録・適用・判定と同じ列で順に実行して Promise を返す。
`device` の関数は、そのプラグインの端末の部分の列で実行して Promise を返す。端末の部分の書く関数 (`actions`) は追跡用の面に出さない。

#### Scenario: 初めの実行

- **WHEN** 追跡用の面の `message.core.getTimeline()` を返す読む関数で `watch` を呼ぶ
- **THEN** 読む関数が 1 回実行され、今の timeline が結果の受け取り手に 1 回渡される

#### Scenario: 追跡用の面に書く関数が無い

- **WHEN** 追跡用の面の `message` の `operator` や `can`、端末の部分を持つテスト用のプラグインの `device` の書く関数 を参照する
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: 追跡用の面の core の型

- **WHEN** 追跡用の面の `message.core.getMessage` の戻り値の型を見る
- **THEN** 読み込んだ message の core の `getMessage` の結果を解決する Promise である

#### Scenario: 端末の部分の読む関数で取り直す

- **WHEN** 追跡用の面の テスト用のプラグインの `device` の読むだけの関数 を返す読む関数で `watch` を呼び、別の通り道からそのプラグインの action で端末固有の設定を書く
- **THEN** 読む関数が実行し直され、書いた値を含む結果が渡される

### Requirement: 取り直しの依存

`watch` は、読む関数の 1 回の実行で追跡用の面を通して呼んだ core のプラグインと、その推移的な依存先を、その実行の依存と SHALL する。
追跡用の面の `device` の関数を呼んだプラグインは、そのプラグインと推移的な依存先を依存にし、加えてそのプラグインの `deviceLocalChanged` も依存の変化とする。
依存のどれかを `plugins` に含む `changed` か、依存の `deviceLocalChanged` が出たら読む関数を実行し直し、新しい結果を受け取り手に渡す。依存を含まない `changed` と `deviceLocalChanged` では実行し直さない。
依存は実行のたびに求め直す。

#### Scenario: 読んだプラグインの変化

- **WHEN** `message.core.getTimeline()` を読む `watch` の後で、message の `post` を呼ぶ
- **THEN** 読む関数が実行し直され、新しい message を含む timeline が受け取り手に渡される

#### Scenario: 依存先の変化

- **WHEN** `message.core.getTimeline()` だけを読む `watch` の後で、tag の `saveTag` を呼ぶ (message は tag に依存する)
- **THEN** 読む関数が実行し直される

#### Scenario: 関わりの無い変化

- **WHEN** `message.core.getTimeline()` だけを読む `watch` の後で、user の `register` を呼ぶ (message は user に依存しない)
- **THEN** 読む関数は実行し直されず、受け取り手は呼ばれない

#### Scenario: 複数のプラグインを組み合わせて読む

- **WHEN** `message.core.getTimeline()` と `user.core.getUsers()` を読む `watch` の後で、user の `register` を呼ぶ
- **THEN** 読む関数が実行し直される

#### Scenario: 実行ごとに依存が変わる

- **WHEN** 1 回目の実行では `user.core.getUsers()` を読み、2 回目の実行からは `message.core.getTimeline()` だけを読む読む関数で、2 回目の実行の後に user の `register` を呼ぶ
- **THEN** 読む関数は実行し直されない

#### Scenario: 関わりの無い端末固有の設定

- **WHEN** `message.core.getTimeline()` だけを読む `watch` の後で、別のプラグインの端末固有の設定を書く
- **THEN** 読む関数は実行し直されない

### Requirement: 実行中の変化

読む関数の実行中に、その実行の依存のどれかを `plugins` に含む `changed` か、依存の `deviceLocalChanged` が出たら、`watch` はその実行の結果 (と例外) を受け取り手に渡さずに捨て、読む関数を実行し直 SHALL す。
実行中に出た複数の変化は、1 回の実行し直しにまとめる。

#### Scenario: 実行中に依存が変わる

- **WHEN** `message.core.getTimeline()` を読んだ後に外から与えた Promise を待つ読む関数で `watch` を呼び、待っている間に message の `post` を呼び、その後で Promise を解決する
- **THEN** 初めの実行の結果は受け取り手に渡されず、`post` の message を含む実行し直しの結果だけが渡される

#### Scenario: 実行中の関わりの無い変化

- **WHEN** 上と同じ読む関数で、待っている間に user の `register` を呼ぶ
- **THEN** 初めの実行の結果がそのまま受け取り手に渡され、実行し直されない

#### Scenario: 実行中に端末固有の設定が変わる

- **WHEN** テスト用のプラグインの `device` の読むだけの関数 を読んだ後に外から与えた Promise を待つ読む関数で、待っている間にそのプラグインの action で端末固有の設定を書き、その後で Promise を解決する
- **THEN** 初めの実行の結果は渡されず、書いた値を含む結果だけが渡される
