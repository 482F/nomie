## ADDED Requirements

### Requirement: 送り手の登録と取り消しの operation

ビルトインのプラグイン `sender` は、type `register({ senderId, publicKey, actor, handle, displayName, allowed })` と `revoke({ senderId })` を持 SHALL つ。
`allowed` は `{ plugin, type }` の一覧で、空でなく重複が無い。
どちらも、operation の user が null でないときだけ許可する。`register` は、handle が handle の規則に合うときだけ許可する。
同じ `senderId` の `register` が複数あれば、ログの順 (`lamport`, `id`) で最も前のものを残す。`revoke` があれば、`register` の前後や届く順によらず、その送り手は取り消し済みになる。
読む口 `getSender(senderId)` は、送り手の登録と取り消しの有無を返し、`listSenders()` はすべての送り手を返す。

#### Scenario: 登録と読み出し

- **WHEN** ログインしたメンバーが `register` を記録する
- **THEN** `getSender` が、その公開鍵・actor・handle・`allowed` を返す

#### Scenario: ログインしていない登録

- **WHEN** user が null の `register` を受信する
- **THEN** その operation は ignored になり、送り手は一覧に現れない

#### Scenario: 先に届いた取り消し

- **WHEN** ある端末が、`revoke` を受信してから、同じ `senderId` の `register` を受信する
- **THEN** その送り手は取り消し済みで、逆の順に受信した端末と同じ状態になる

#### Scenario: 重なった登録

- **WHEN** 同じ `senderId` の 2 つの `register` を、端末ごとに逆の順で受信する
- **THEN** どの端末でも、ログの順で前の `register` の内容が残る
