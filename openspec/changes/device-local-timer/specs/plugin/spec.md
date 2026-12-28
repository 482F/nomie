## MODIFIED Requirements

### Requirement: 端末の部分

プラグインの定義は、任意の部分 `.device(関数)` を持てる。関数は自分の `core` だけを受け取り、画面から呼ぶ関数 `actions` と、省略できる `reads` (画面が `watch` の中でも呼べる、読むだけの関数)・`firings` (鳴らす一覧。firing を参照)・`settle` (鳴らす土台の出来事を受け取る) を返 SHALL し、
`blobRefs` を宣言したプラグインでは `wants` (要る中身の一覧) も返す。
返した関数は、呼ばれるたびに context を引数で受け取る。`actions` と `settle` の context は端末固有の設定の口 `deviceLocal` (宣言した鍵だけ。device-local を参照) の読み書きと、`blobRefs` を宣言したプラグインでは中身の参照を読む口・上限の無い端末固有の値の口 `values`・手元から消す口を持つ。
`reads`・`firings`・`wants` の context は読むだけの口を持つ。context はその呼び出しの間だけ使え、終わった後に使うと失敗する。どの context も自分の `actions` を持たない。`blobRefs` を宣言しないプラグインが `wants` を返すのは型エラーで、型を外して返したら、ワークスペースは開き、その端末の部分だけを使わずに (呼び出しは失敗する) 理由を本体のコンソールに出す。
`core` と参照を読む口は、画面向けの公開と同じく、1 回の呼び出しごとにほかの処理と並ばずに読む。作り直しの途中の表は見えない。
1 つのプラグインの端末の部分の呼び出し (`actions`・`reads`・`wants`・`firings`・`settle`) は 1 本の列に通る。手元から消す口は、消す中身を取り寄せの要る一覧から先に外してから消し、`wants` の呼び直しは今の呼び出しが列を出た後に行う。中身の DB を待つのは、参照を読む口・手元から消す口・`wants` だけである。
端末の部分は本体の側で動き、ワークスペース DB に書かず、operation を作らない。端末固有の値は、ほかの端末に送らず、ワークスペースの登録を外すと消える。
`actions` と `reads` は画面の側の公開面に、`reads` だけは追跡用の面にも、`device` として出る。引数と戻り値は JSON の値に限る。

#### Scenario: 画面から呼ぶ

- **WHEN** 端末固有の設定を書く action を画面の側から呼び、開き直して、値を読む action を呼ぶ
- **THEN** 書いた値が返り、ログには何も増えず、同じワークスペースのほかの端末の値は変わらない

#### Scenario: 作り直しの間に呼ぶ

- **WHEN** プラグインの作り直しを途中で止めている間に、そのプラグインの端末の部分から参照を読む
- **THEN** 作り直しが終わってから、作り直した後の参照が返る

#### Scenario: 中身を使わないプラグイン

- **WHEN** `blobRefs` を宣言せずに、`wants` を返す端末の部分を書く
- **THEN** 型エラーになり、型の検査を外して読み込むと、ワークスペースは開き、その端末の部分の呼び出しは失敗する

#### Scenario: 消すと止まらない

- **WHEN** `.device(keepAll())` のプラグインの action で中身を手元から消す
- **THEN** action は終わり、消した中身は取り寄せの要る一覧に無く、その後で `wants` が呼び直される

#### Scenario: 終わった後の context

- **WHEN** action が受け取った context を取っておき、action が終わった後で、その context の `deviceLocal.set` を呼ぶ
- **THEN** 失敗し、端末固有の設定は変わらない

#### Scenario: 読む関数から書く

- **WHEN** `reads` の関数が、型の検査を外して、受け取った context の `deviceLocal.set` を呼ぶ
- **THEN** 失敗する

#### Scenario: 鳴らすだけのプラグイン

- **WHEN** `blobRefs` を宣言せずに、`firings` と `actions` だけを返す端末の部分を書いたプラグインを読み込む
- **THEN** 読み込める

#### Scenario: watch で端末の部分を読む

- **WHEN** 画面の側の `watch` の中で端末の部分の `reads` の関数を呼び、別の通り道から action で端末固有の設定を書く
- **THEN** `watch` の関数が実行し直され、書いた値を読む
