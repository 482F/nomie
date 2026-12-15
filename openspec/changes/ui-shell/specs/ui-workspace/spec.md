## MODIFIED Requirements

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

## ADDED Requirements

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
