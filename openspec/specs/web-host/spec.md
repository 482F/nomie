# web-host Specification

## Purpose

client-web の本体 (端末の層と、画面と本体の境の本体の側) の置き場所と保存先を決める。
本体はページとは別の Worker に置き、端末 DB とワークスペース DB をブラウザの OPFS に保存する。origin の中で DB を開いて使う本体は 1 つだけで、後から開いたタブが引き継ぐ。
画面は、本体の用意が失敗したことを、種類の分かる失敗として受け取る。
この capability のシナリオはブラウザでしか確かめられず、`client-web/scripts/` のブラウザでの確認で確かめる (`pnpm run check` には入らない)。確かめるブラウザは PC の Chromium だけである。

## Requirements

### Requirement: OPFS の保存先

client-web の本体は、端末 DB を OPFS のディレクトリ `/nomie/terminal` に、ワークスペース DB を `/nomie/workspaces/<actorId>` に置 SHALL く。
端末 DB は、既存を開き、無ければ新しく作る。作るときに別の本体が先に作っていれば、それを開く。
ワークスペース DB は、登録のときに新しく作り、用意のときに既存を開き (無ければ「ワークスペース DB が無い」)、外すときに消す。
開くときに同じ DB が別の場所 (前の本体) で開かれていれば、閉じられるまで待つ。
消すときは、そのディレクトリの DB の中身を消し、空になったディレクトリを消す。開いている DB は消さない。
OPFS は origin ごとなので、保存した登録は同じ origin でだけ見える。開発サーバは決まった番号 (35942) でだけ配り、その番号が使えなければ起動しない。

#### Scenario: 再読み込みしても残る

- **WHEN** ページでワークスペースを開いて operator を呼び、ページを再読み込みする
- **THEN** 再読み込みした画面の一覧に、そのワークスペースが同じ識別子の開いた状態であり、operator の結果を core で読める

#### Scenario: 並べて呼んだ operator

- **WHEN** ページでワークスペースを開き、operator を 10 回、それぞれの結果を待たずに続けて呼んでから、すべてを待ち、ページを再読み込みする
- **THEN** 10 回の operator はどれも resolve し、再読み込みした画面で 10 回の結果をすべて core で読める

#### Scenario: 外すと OPFS から消える

- **WHEN** ページでワークスペースを開いてから `remove` する
- **THEN** OPFS に、そのワークスペースの actorId のディレクトリは無く、再読み込みした画面の一覧は空である

#### Scenario: 形式の記録が違うワークスペース DB を開き直す

- **WHEN** ページでワークスペースを開き、本体を閉じてから、そのワークスペース DB のログの形式の記録を今の形式と違う値に書き換えて、ページを再読み込みする
- **THEN** 再読み込みした画面の一覧のそのワークスペースは「形式の変化」で開けない

#### Scenario: プラグインの形式の記録が違うワークスペース DB を開き直す

- **WHEN** ページでワークスペースを開いて tag の operator を呼び、本体を閉じてから、そのワークスペース DB の tag の形式の記録を今の形式と違う値に書き換えて、ページを再読み込みする
- **THEN** 再読み込みした画面の一覧のそのワークスペースは開いた状態で、tag の operator の結果を core で読める

#### Scenario: 形式の記録が違う端末 DB を開き直す

- **WHEN** ページを開き、本体を閉じてから、端末 DB の形式の記録を今の形式と違う値に書き換えて、ページを再読み込みする
- **THEN** 再読み込みした画面の側のつなぐ処理は `TerminalSetupFailedError` で reject し、その原因は形式の変化である

### Requirement: 本体は専用の Worker に置く

client-web は、本体を、ページが作る専用の Worker に置き、画面の側の端末の層とは MessagePort でつな SHALL ぐ。
ワークスペース DB と端末 DB の接続は、本体の Worker の中で、DB ごとの Worker に置く。
client-web のファイルで本体の側 (client-core の本体の側の module、pinipi のクライアント、sql-store) を import するのは、本体の Worker の入口だけである。本体の Worker の入口はどこからも import されず、ページの module を import しない。
画面の側のつなぐ処理が決着する前に本体の Worker が失敗 (module の読み込みの失敗など) を出したら、ページはつなぐ処理を `TerminalSetupFailedError` で失敗にし、本体の Worker を終える。

#### Scenario: 画面の側から使う

- **WHEN** ページを開き、画面の側の端末の層でワークスペースを開いて operator を呼ぶ
- **THEN** operator は resolve し、ページの外の Worker で端末の層が動き、ページのエラーは出ない

#### Scenario: ビルドした画面

- **WHEN** client-web をビルドし、ビルドしたものを開いてワークスペースを開き、operator を呼ぶ
- **THEN** operator は resolve し、ページのエラーは出ない

### Requirement: 1 つのタブだけが使い、後から開いたタブが引き継ぐ

origin の中で、DB を開いて使う本体は、いつも 1 つだけで SHALL ある。後から開いたタブの本体は、前の本体から引き継ぎ、前の本体は端末の層を閉じる (登録とワークスペース DB は消さない)。
用意の途中で引き継がれた本体は、DB を開く待ちを取り下げ、用意を終えてから閉じる。前の本体は、閉じる処理が決着したら (失敗しても)、受けた要求に応答してから本体の Worker を終える。
引き継いだ本体は、前の本体が DB を閉じるか本体の Worker が終わるのを待ってから開く。引き継がれたタブの画面の側の端末の層は、本体が閉じたことを受け取り、閉じた状態になる。引き継がれたタブは自動で取り戻さない。

#### Scenario: 後から開いたタブが引き継ぐ

- **WHEN** タブ A でワークスペースを開いて operator を呼び、同じ origin のタブ B を開く
- **THEN** タブ B の一覧に、そのワークスペースが開いた状態であり、A の operator の結果を core で読める。タブ A の画面の側の端末の層は閉じた状態で、A のハンドルは閉じたになる

#### Scenario: 引き継がれたタブの要求

- **WHEN** タブ A を開き、タブ B に引き継がせてから、タブ A の画面の側の端末の層で `open` する
- **THEN** `open` は `TerminalClosedError` で reject し、タブ B の一覧は変わらない

#### Scenario: 2 つのタブをほぼ同時に開く

- **WHEN** タブ A でワークスペースを開いて閉じずに、タブ B と C を待たずに続けて開く
- **THEN** B と C のうち一方だけの画面の側の端末の層が開いた状態の一覧を持ち、他方は閉じた状態になるか、つなぐ処理が `TerminalClosedError` で reject する。どちらの画面も、つなぐ処理が決着せずに止まることは無い

#### Scenario: 空の origin で 2 つのタブをほぼ同時に開く

- **WHEN** OPFS に何も無い origin で、タブ B と C を待たずに続けて開く
- **THEN** B と C のうち一方だけの画面の側の端末の層が空の一覧を持ち、他方は閉じた状態になるか、つなぐ処理が `TerminalClosedError` で reject する。どちらのつなぐ処理も `TerminalSetupFailedError` にならない

### Requirement: 保存領域の持続化を求める

client-web のページは、起動時に `navigator.storage.persist()` を呼 SHALL ぶ。結果を待たず、結果によって振る舞いを変えない (結果はコンソールに出す)。呼べない環境では呼ばない。

#### Scenario: 起動時に求める

- **WHEN** ページを開く
- **THEN** コンソールに持続化の要求の結果が出て、ページのエラーは出ない
