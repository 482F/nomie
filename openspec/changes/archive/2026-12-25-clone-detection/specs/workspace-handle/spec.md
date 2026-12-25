## MODIFIED Requirements

### Requirement: ワークスペースを開く

画面の側の端末の層の `open` は、接続の設定 (サーバの URL とパスワード、ワークスペースの名前とパスワード) とプラグインの定義の組 (キー → 定義) を受け取り、
本体で、その定義とその依存先と user プラグインを読み込み、未適用の operation を再試行し、同期を用意してから接続を始め、
ハンドルと、渡した定義の組の公開面と `watch` (`select` の結果と同じもの) を返 SHALL す。
接続の終わりを待たずに返す。operation は登録の actorId で記録する (terminal を参照。新しく登録したワークスペースは新しい actorId を使い、用意し直して開いた登録は、登録したときの actorId を使う。ただし、登録の端末の印が今の印と違えば、用意で振り直した actorId を使う)。
プラグインの読み込みに失敗したら reject し、接続を始めない。

#### Scenario: 接続を待たずに開く

- **WHEN** 接続を受け付けないサーバの URL を設定して開き、返された公開面の operator を呼んでから core で読む
- **THEN** `open` は resolve し、operator で作った operation の結果を core で読める

#### Scenario: 読み込みの失敗

- **WHEN** 本体の開けるプラグインの一覧に、テーブル名が tag と重なるテスト用のプラグインを入れておき、tag とそのプラグインの組で開き、その後で同じ設定で tag だけの組で開く
- **THEN** 1 回目の `open` は reject してサーバに接続せず、2 回目の `open` は resolve する

#### Scenario: 用意し直した後も同じ actorId

- **WHEN** operation の actor を読めるテスト用のプラグインでワークスペースを開いて operator を呼び、本体の端末の層を閉じて同じ保存先で用意し直してから、再び operator を呼ぶ
- **THEN** 2 つの operation の actor は同じである

#### Scenario: 外して開き直すと新しい actorId

- **WHEN** 端末 a と b で同じワークスペースを開いて接続し、a で operator を呼んで b に届いてから、a でそのワークスペースを `remove` して同じ設定で開き直し、再び operator を呼ぶ
- **THEN** a の 2 つの operation の actor は異なり、2 つ目の operation も b に届いて、b の core で読める
