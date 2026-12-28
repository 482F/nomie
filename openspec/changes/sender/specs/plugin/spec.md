## ADDED Requirements

### Requirement: 送り手が送ってよい type の宣言

プラグインの定義は、`.sendable({ <type>: true })` で、送り手 (sender-runtime) が送ってよい自分の type を宣言 SHALL できる。自分の type でない名前は型エラーになる。
宣言は DB の形式の記録には入らない (変えても作り直さない)。宣言しない type は、送り手が送れず、取り込む端末も受け付けない。
宣言する type は、どの lamport の operation でもほかの人が作った record を書き換えず、operation の関数を通らないスキーマに合うだけの body でも consume と allow が壊れないものとする。この条件は検査では守れず、プラグインの点検で守る。ビルトインのプラグインは、どの type も宣言しない。

#### Scenario: 宣言と形式

- **WHEN** 既存のワークスペースで、プラグインが type `addItem` を送ってよいと宣言した版に変えて開く
- **THEN** プラグインは作り直されず、送り手の部品と取り込む端末は `addItem` を送ってよい type として扱う

#### Scenario: 自分の type でない宣言

- **WHEN** プラグインが、自分の type に無い名前を送ってよいと宣言する
- **THEN** 型エラーになる
