## ADDED Requirements

### Requirement: 端末固有の設定の宣言

プラグインの定義は、任意の部分 `.deviceLocal({ 鍵: { schema, reason } })` で、端末固有の設定の鍵を宣言できる。
鍵は `[a-z][a-z0-9-]*` に合う 32 文字までの名前で、1 つのプラグインに 16 個まで。`schema` は body のスキーマと同じ書き方の JSON のスキーマ、`reason` は空でない 200 文字までの文字列である。スキーマに `jsonObject` は使えない (body と同じ)。
規則に合わない宣言は、`define()` が例外を投げ SHALL る。宣言は定義 (`PluginDefinition` の `deviceLocal`) に載り、ほかの場所に同じ宣言を書かない。

#### Scenario: 宣言の数が多すぎる

- **WHEN** 17 個の鍵を宣言したプラグインを `define()` する
- **THEN** 例外が投げられる

#### Scenario: 理由が空

- **WHEN** `reason` が空の文字列の鍵を宣言したプラグインを `define()` する
- **THEN** 例外が投げられる

#### Scenario: 鍵の名前

- **WHEN** 鍵 `timer:1` を宣言したプラグインを `define()` する
- **THEN** 例外が投げられる

### Requirement: 端末固有の設定の読み書き

端末の部分は、宣言した鍵だけを `deviceLocal.get(鍵)`・`deviceLocal.set(鍵, 値)`・`deviceLocal.update(鍵, fn)` で読み書き SHALL する (値 `undefined` は消す。`update` は読んでから書くまでを 1 つのトランザクションで行う)。
`get` の戻り値の型は、宣言のスキーマから導いた型か `undefined` である。宣言に無い鍵は型エラーになり、実行時にも失敗する。
スキーマに合わない値の `set` は、何も書かずに失敗する。保存した値がスキーマに合わない (宣言が変わった) ときは、`get` は `undefined` を返す。
`update` の `fn` は同期の関数である (型で限る)。書いた値が前と同じなら `deviceLocalChanged` を出さない。値は、ほかの端末に送らず、ログに何も増やさない。

#### Scenario: 書いて読む

- **WHEN** 鍵 `runs` を宣言したプラグインの端末の部分で `runs` に値を書き、本体の端末の層を閉じて開き直し、`runs` を読む
- **THEN** 書いた値が返り、ログは増えず、同じワークスペースのほかの端末の `runs` は無いままである

#### Scenario: 宣言に無い鍵

- **WHEN** 端末の部分が、型の検査を外して宣言に無い鍵に書く
- **THEN** 失敗し、端末固有の DB は変わらない。型の上では、宣言に無い鍵は型エラーである

#### Scenario: スキーマに合わない値

- **WHEN** 数を値とするスキーマで宣言した鍵に、文字列を書く
- **THEN** 失敗し、前の値が残る

### Requirement: 端末固有の設定の上限

1 つのプラグインの、宣言した鍵の値の JSON の UTF-8 の長さの合計は、4096 バイトを超えて SHALL はならない。
超える書き込みは、何も書かずに `DeviceLocalTooLargeError` で失敗する。設定は端末固有の DB の表 `device_settings` に置き、上限はその表の中だけで数える。

#### Scenario: 上限を超える

- **WHEN** 2 つの鍵に、合わせて 4096 バイトを超える値を書く
- **THEN** 2 つ目の `set` は `DeviceLocalTooLargeError` で失敗し、1 つ目の値だけが残る

#### Scenario: keepAll の値は数えない

- **WHEN** `keepAll` を使い、5000 個の中身を「取らない」にしたプラグインが、宣言した鍵に 4000 バイトの値を書く
- **THEN** 書ける

### Requirement: 開くときに使われない設定を消す

ワークスペースを開くとき、端末の部分を作る前に、次の端末固有の設定を 1 つのトランザクションで消 SHALL す:
読み込んだプラグインに無いプラグインの設定、宣言に無い鍵の設定、宣言のスキーマに合わない設定。
消したプラグインがあれば、`deviceLocalChanged` を出す。ワークスペースからプラグインを外す操作は無いので、読み込んだプラグインに無い値は、名前を変えた定義で開いたときなどに生じる。

#### Scenario: 外す操作ができたら

- **WHEN** テストで登録の行のプラグインの一覧から、端末固有の設定を書いたプラグインを除いて開き直す (外す操作はまだ無いので、テストで書き換える)
- **THEN** そのプラグインの設定は端末固有の DB に無い

#### Scenario: 宣言から鍵を消す

- **WHEN** 鍵 `a` と `b` に値を書いたプラグインを、`b` だけを宣言する定義に変えて開き直す
- **THEN** `a` の値は消え、`b` の値は残る


### Requirement: 上限の無い置き場を渡さない

プラグインの端末の部分が受け取る端末固有の口は `deviceLocal` だけで SHALL ある。中身を使うプラグインも、鍵や値を自由に置ける端末固有の口を受け取らない。
今の端末固有の DB の `device_values` の行 (前の版の `keepAll` の値) は、開くときに消す。表の形式は変えない。

#### Scenario: 端末の部分の型

- **WHEN** `blobRefs` を宣言したプラグインの端末の部分の関数で、受け取った context の `values` を読む
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: 前の keepAll の値

- **WHEN** この change の前の `keepAll` が書いた値 (鍵 `policy` と `blob:<番号>`) のある端末固有の DB を開く
- **THEN** 開け、`device_values` の行は無く、取り方は既定 (`unmetered`) である

### Requirement: 使う箇所に注記を求める lint の規則

eslint の規則 `nomie/device-local-reason` は、識別子かメンバーの `deviceLocal` に対するメンバー呼び出しと、`deviceLocal` を別の名前に移す式 (代入・別名の分割代入・関数の引数に渡すこと) の、それぞれの使用の行の直前の行に、
空でない理由を持つコメント `// device-local: <理由>` が無ければエラーに SHALL する。1 つのコメントが覆うのは次の 1 行だけである。同じ名前のまま受け取る分割代入は対象にしない。nomie の eslint の設定で有効にする。

#### Scenario: 注記が無い

- **WHEN** 直前の行にコメントの無い `await deviceLocal.get('runs')` を lint する
- **THEN** エラーになる

#### Scenario: 理由が空

- **WHEN** 直前の行が `// device-local:` だけの `await deviceLocal.set('runs', runs)` を lint する
- **THEN** エラーになる

#### Scenario: 別名に移す

- **WHEN** 直前の行にコメントの無い `const local = context.deviceLocal` を lint する
- **THEN** エラーになる

#### Scenario: 引数に渡す

- **WHEN** 直前の行にコメントの無い `await helper(deviceLocal)` を lint する
- **THEN** エラーになる

#### Scenario: 1 つのコメントで 2 行

- **WHEN** 直前の行に注記がある `deviceLocal.get('a')` の行と、その次の行の `deviceLocal.set('b', 1)` を lint する
- **THEN** 2 行目はエラーになる

#### Scenario: 同じ名前の分割代入

- **WHEN** コメントの無い `.device(({ deviceLocal }) => ({ ... }))` を lint する (中の呼び出しには注記がある)
- **THEN** エラーにならない

#### Scenario: context のメンバー

- **WHEN** 直前の行にコメントの無い `await context.deviceLocal.update('runs', fn)` を lint する
- **THEN** エラーになる

#### Scenario: 注記がある

- **WHEN** 直前の行が `// device-local: 動いているタイマーはこの端末だけで鳴らす` の `await deviceLocal.update('runs', fn)` を lint する
- **THEN** エラーにならない
