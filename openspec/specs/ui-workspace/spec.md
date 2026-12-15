# ui-workspace Specification

## Purpose

画面の部品が、アプリに 1 つの端末の層と今のワークスペースの識別子を Vue の provide/inject で受け取り、識別子からワークスペースの状態と公開面を得る口。ワークスペースごとに変わるもの (ハンドル・公開面) は provide しない。

## Requirements

### Requirement: 端末の層を Vue のアプリに渡す

client-web は、つないだ後の画面の側の端末の層を部品の木に渡す口 (`provideTerminal(terminal)`。部品の setup で呼ぶ) を持ち、画面の部品はそれを inject して使 SHALL う。
アプリに渡す口 (`installTerminal`) は持たな SHALL い (渡す口を 1 つにする)。
`client-web/src` の中で、ページの端末の層の module (`terminal.ts`) を import するのは、アプリを組み立てる `main.ts` だけと SHALL する (lint)。
部品は `useTerminal()` で端末の層そのもの (一覧・`open`・`remove`) を得る。端末の層を渡していない部品で `useTerminal` か `useWorkspace` を呼ぶと、例外を投げ SHALL る。

#### Scenario: 端末の層を渡していない

- **WHEN** 端末の層を渡さない部品の木で、識別子を provide した部品の子が `useWorkspace` を呼ぶ
- **THEN** 子の setup が例外を投げる

#### Scenario: 部品が端末の層の module を import する

- **WHEN** `client-web/src` の `main.ts` 以外のファイルが `terminal.ts` を import する
- **THEN** `pnpm run lint` が失敗する

### Requirement: 今のワークスペースの識別子を部品の木に渡す

`provideWorkspaceId(id)` は、部品の setup で、今のワークスペースの識別子 (文字列か null。値・ref・getter) をその部品より下の木に渡 SHALL す。
入れ子にしたときは、最も近い provide の値を使 SHALL う。null は今のワークスペースが無いことを表す。
識別子を 1 つも provide していない部品と、`provideWorkspaceId` を呼んだ部品自身で `useWorkspace` を呼ぶと (呼んだ順によらず)、例外を投げ SHALL る
(Vue の inject は親の provide を読むので、自分で渡した識別子でなく外側の識別子を使ってしまうため)。

#### Scenario: 入れ子の上書き

- **WHEN** 親が識別子 a を、その子の 1 つが識別子 b を provide し、親の直下の部品と b を provide した部品の子が、それぞれ `useWorkspace` を呼ぶ
- **THEN** 前者の状態は a の、後者の状態は b の状態である

#### Scenario: 識別子を provide していない

- **WHEN** 端末の層を渡したアプリで、識別子を provide していない部品が `useWorkspace` を呼ぶ
- **THEN** 部品の setup が例外を投げる

#### Scenario: 自分で識別子を provide した部品

- **WHEN** 親が識別子 a を provide し、子が setup で識別子 b を provide してから、同じ子の setup で `useWorkspace` を呼ぶ
- **THEN** 子の setup が例外を投げる

#### Scenario: 自分で識別子を provide する前に使った部品

- **WHEN** 親が識別子 a を provide し、子が setup で `useWorkspace` を呼んでから、同じ子の setup で識別子 b を provide する
- **THEN** 子の setup が例外を投げる

### Requirement: 識別子から公開面を得る

`useWorkspace(defs)` は、inject した識別子と端末の層から、定義の組 (呼んだ時点のもので固定する) の状態を読み取り専用の浅い ref (ハンドルと公開面を Vue の proxy で包まない) で返 SHALL す。状態は `status` で分ける:

- 端末の層が閉じた: `terminalClosed` (他のどの状態よりも先に決まる)
- 識別子が null: `none`
- 一覧に識別子の項目が無い: `notFound` (識別子を持つ)
- 開けなかった項目: `failed` (識別子と、一覧の項目の理由を持つ)
- 開いた項目で、ハンドルの `select(defs)` が null: `unavailable` (識別子とハンドルを持つ)
- 開いた項目で、`select(defs)` が公開面を返す: `ready` (識別子・ハンドル・公開面・`watch` を持つ)

#### Scenario: 開いたワークスペースの公開面を使う

- **WHEN** 端末の層で tag を含む定義の組でワークスペースを開き、その識別子を provide した部品で tag の定義の組の `useWorkspace` を呼び、`ready` の公開面の operator を呼んでから core で読む
- **THEN** 状態は `ready` で、operator で作った operation の結果を core で読める

#### Scenario: 読み込んでいない定義の組

- **WHEN** tag だけでワークスペースを開き、その識別子で message の定義の組の `useWorkspace` を呼ぶ
- **THEN** 状態は `unavailable` で、ハンドルの識別子は開いたワークスペースの識別子である

#### Scenario: 開けなかった項目

- **WHEN** ワークスペース DB が無い登録を持つ保存先で端末の層を用意し、その項目の識別子で `useWorkspace` を呼ぶ
- **THEN** 状態は `failed` で、理由は一覧の項目の理由と等しい

#### Scenario: 識別子が null と一覧に無い識別子

- **WHEN** null を provide した部品と、一覧に無い文字列を provide した部品で、それぞれ `useWorkspace` を呼ぶ
- **THEN** 前者の状態は `none`、後者は `notFound` である

### Requirement: 状態を求め直す

`useWorkspace` は、端末の層の一覧の変化 (その識別子の項目のもの)、端末の層が閉じたこと、provide した識別子の変化のたびに、状態を求め直 SHALL す。
部品が外れたら、端末の層に足したリスナを外 SHALL す。

#### Scenario: 外すと状態が変わる

- **WHEN** 状態が `ready` の部品があるときに、端末の層でそのワークスペースを `remove` する
- **THEN** 状態は `notFound` になる

#### Scenario: 識別子が変わると状態が変わる

- **WHEN** 2 つのワークスペースを開き、ref で 1 つ目の識別子を provide して `ready` になってから、ref を 2 つ目の識別子に変える
- **THEN** 状態は 2 つ目のワークスペースの `ready` になる (ハンドルの識別子が 2 つ目のもの)

#### Scenario: 端末の層が閉じる

- **WHEN** 状態が `ready` の部品があるときに、本体の端末の層を閉じる場合と、境の本体の側を終える (`end`) 場合
- **THEN** どちらも状態は `terminalClosed` になる

#### Scenario: 部品が外れるとリスナを外す

- **WHEN** `useWorkspace` を呼んだ部品を外してから、端末の層でそのワークスペースを `remove` する
- **THEN** 外した部品の状態は変わらず、端末の層に足したリスナの数は部品を作る前と同じである

#### Scenario: 端末の層が閉じるときに途中の状態を描かない

- **WHEN** 状態が `ready` の部品の状態を `flush: 'sync'` の watch で記録してから、本体の端末の層を閉じる
- **THEN** 記録は `terminalClosed` の 1 件だけで、`notFound` を含まない

### Requirement: 一覧を Vue の状態にする

`useEntries()` は、端末の層の一覧を読み取り専用の浅い ref で返 SHALL し、一覧の変化と端末の層が閉じたことで求め直 SHALL す。部品が外れたら、足したリスナを外 SHALL す。

#### Scenario: 開くと一覧に加わる

- **WHEN** `useEntries` を呼んだ部品があるときに、端末の層でワークスペースを開く
- **THEN** ref の一覧にその項目が加わる

#### Scenario: 部品が外れるとリスナを外す

- **WHEN** `useEntries` を呼んだ部品を外す
- **THEN** 端末の層に足したリスナの数は部品を作る前と同じである

### Requirement: ハンドルのユーザと接続の状態を Vue の状態にする

`useHandleStatus(handle)` は、ハンドル (値・ref・getter。null 可) のログイン中のユーザと接続の状態を、読み取り専用の浅い ref で返 SHALL す。
ハンドルの `userChanged`・`connectionChanged` で更新 SHALL し、渡したハンドルが替わったら付け替え SHALL、部品が外れたらリスナを外 SHALL す。ハンドルが null なら、ユーザと接続の状態はともに null である。

#### Scenario: ログインすると更新する

- **WHEN** `useHandleStatus` を呼んだ部品があるときに、ハンドルで `login` する
- **THEN** ref のユーザがログインしたユーザになる

#### Scenario: ハンドルが替わる

- **WHEN** ref で 1 つ目のハンドルを渡してから、ref を 2 つ目のハンドルに変え、1 つ目のハンドルで `login` する
- **THEN** ref のユーザは 2 つ目のハンドルのユーザのままで、1 つ目のハンドルに足したリスナは外れている

#### Scenario: 部品が外れるとリスナを外す

- **WHEN** `useHandleStatus` を呼んだ部品を外す
- **THEN** ハンドルに足したリスナの数は部品を作る前と同じである
