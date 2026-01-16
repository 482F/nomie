# CRDT を用いたチャットアプリケーション設計

## 概要

モバイルデバイス間でP2Pデータ同期を行い、Slackライクなチャットアプリケーションを構築する。
CmRDT（Operation-based CRDT）方式を採用し、各操作（operation）のみを共有して参照用データを生成する。

## 設計方針

### 基本戦略

- **UUID**: UUIDv7を使用（時系列ソート補助用）
- **因果関係保証**: Lamportタイムスタンプを使用
- **操作履歴**: 全操作を保持し、履歴が無限に増えることを許容
- **削除**: 物理削除は実装せず、論理削除のみ（削除後も編集・リアクション可能）
- **初期同期**: 新規参加者には全操作履歴を送信
- **冪等性**: 各operationにUUIDを付与し、重複実行を防ぐ

## 操作の例

```javascript
// 1. メッセージ送信
{
  uuid: 'xxxx',
  lamport: 5,
  syncedDate: '2026-01-23T10:00:05.000Z',
  body: {
    type: 'createMessage',
    body: 'message body!'
  }
}

// 2. リアクション付与
{
  uuid: 'yyyy',
  lamport: 8,
  syncedDate: '2026-01-23T10:00:08.000Z',
  body: {
    type: 'addReaction',
    targetMessageId: 'xxxx',
    reactionId: '+1'
  }
}
```

## Lamportタイムスタンプ

### 概要

分散システムでイベントの因果順序を追跡する方法。各ノードが論理時計（カウンター）を持つ。

### ルール

1. **イベント発生時**: カウンターを +1
2. **メッセージ送信時**: 現在のカウンター値を添付
3. **メッセージ受信時**: `max(自分のカウンター, 受信したカウンター) + 1` に更新

### 例

```javascript
// 端末Aでメッセージ作成
端末A.counter = 5
operation_a = { lamport: 5, uuid: "xxxx", body: "Hello" }

// 端末Bが受信
端末B.counter = 3
受信: lamport = 5
端末B.counter = max(3, 5) + 1 = 6
```

### 引用メッセージの因果関係

```javascript
// 端末Cの初期状態
端末C.counter = 3

// 1. 端末Aからメッセージaを受信
operation_a = { lamport: 5, ... }
端末C.counter = max(3, 5) + 1 = 6

// 2. 端末Bからメッセージbを受信
operation_b = { lamport: 8, ... }
端末C.counter = max(6, 8) + 1 = 9

// 3. 端末Cがa, bを引用してメッセージc作成
端末C.counter = 9 + 1 = 10
operation_c = {
  lamport: 10,
  body: {
      quotedMessages: ['a_uuid', 'b_uuid']
  },
  ...
}

// 結果: 5 < 8 < 10 で因果関係が保証される
```

受信したすべての操作のLamport値を自分のカウンターに反映することで、「それらの操作を知っている」という情報が自動的に次の操作のLamport値に含まれる。

## Tie-break（同点決勝）

### 問題

並行して発生した操作が同じLamport値になる場合がある。

```javascript
端末A: { uuid: "xxx", lamport: 10 }
端末B: { uuid: "yyy", lamport: 10 }
```

### 解決策

全ノードで同じソートルールを適用し、決定論的に順序を決定する。

```javascript
operations.sort((a, b) => {
  // 1. まずLamportで比較
  if (a.lamport !== b.lamport) {
    return a.lamport - b.lamport
  }

  // 2. Lamportが同じ場合、uuidで決定論的に順序を決める
  return a.uuid.localeCompare(b.uuid)
})
```

**重要**:

- 操作のLamport値は後から書き換えない（不変）
- Tie-breakは「ソート時のルール」であって、値の書き換えではない
- 同じLamport値 = 因果関係がない並行操作
- UUIDで決定論的な順序をつけるだけ

## コンフリクト解決戦略

同一メッセージを複数の端末で同時編集した場合の戦略は、アプリケーション開発者が決定する。

### 1. Last-Write-Wins (LWW) - 後勝ち

```javascript
// Lamport値（+tie-break）が大きい方を採用
message.body = operations
  .filter(
    (op) => op.type === 'modifyMessageBody' && op.targetMessageId === 'xxx'
  )
  .sort(compareLamport)
  .at(-1).body // 最後の編集を採用
```

- シンプルで実装が楽
- データロスの可能性（片方の編集が消える）

### 2. マージ戦略

```javascript
// 両方の編集を何らかの形で統合
// 例: "編集A / 編集B" のように両方表示
// 例: OT (Operational Transformation) で差分マージ
```

### 3. コンフリクト検出 + ユーザ解決

```javascript
if (hasConcurrentEdits(messageId)) {
  message.conflictState = {
    versions: [editA, editB],
    status: 'NEEDS_RESOLUTION',
  }
  // UIで両方の編集を表示し、ユーザに選択させる
}
```

### 推奨戦略（Slackライク）

- **メッセージ編集**: LWW（後勝ち）
- **リアクション**: Set CRDT（追加は全部マージ、削除は墓石）
- **削除フラグ**: LWWまたは「削除操作が常に優先」

## 通信とアーキテクチャ

### サーバーの役割

- **ステートレス中継サーバー**: WebSocketによる操作の中継のみ
- **永続化なし**: 全操作はクライアント側でのみ保持
- **制約**: 全クライアントがオフラインの場合、データ復旧不可（許容）

### syncedDate による同期管理

各operationに `syncedDate` プロパティを追加し、サーバー経由で同期された時刻を記録する。

```javascript
// 端末がoperationを作成してサーバーに送信
端末A → server: operation (syncedDate なし)

// サーバーが受信時刻を付与して配信
server: syncedDate = new Date() を設定
server → 全端末: operation (syncedDate 付き)

// 各端末で保存
端末B: operation を保存（syncedDate を含む）
```

### オフライン復帰時の同期フロー

```javascript
// 1. lastSyncedDate 以降の operation を要求
端末A → server: {
  type: 'syncRequest',
  lastSyncedDate: '2026-01-23T09:50:00.000Z'
}

// サーバーが接続中の端末から1台を選択（ランダムなど）
server → 選ばれた端末: {
  type: 'syncRequest',
  from: 'nodeA',
  lastSyncedDate: '2026-01-23T09:50:00.000Z'
}

// 選ばれた端末が該当する操作を応答
選ばれた端末:
  const ops = operations.filter(op => op.syncedDate > request.lastSyncedDate)
選ばれた端末 → server → 端末A: ops

// 端末Aが受信・適用
端末A:
  受信した操作をUUIDで重複除外
  Lamportタイムスタンプでソート
  順次適用
  lastSyncedDate を更新

// 2. 自身の未同期operationを全クライアントに送信
端末A → server: {
  type: 'sendOperations',
  operations: [未同期のoperation配列]
}
server → 全端末: 各operationにsyncedDateを付与して配信
```

### 同期の特性

**利点:**

- 通信量の削減: 1台のみが応答
- 重複応答の回避: サーバーが制御
- サーバーのステートレス性: 選択ロジックのみ、永続化不要

**遅延到達への対応:**

```javascript
// 端末Cが長期間オフライン後に復帰
時刻 T1: 端末A, B が T0 に同期済みで、A は現在はオフライン（lastSyncedDate = T0）
時刻 T3: 端末C が復帰し、古い操作を送信
         → server が syncedDate = T3 を付与
         → B はオンラインのため、即時受信 & lastSyncedDate = T3
時刻 T4: 端末A がオンラインに復帰し、同期要求（lastSyncedDate = T0）
         → syncedDate > T1 の操作として端末Cの操作を取得
         → Lamportでソートすれば正しい因果順序で適用される
         → lastSyncedDate = T4
         → 同期完了までに受信した単一 operation は保存しつつ lastSyncedDate は更新しない
```

## 懸念事項と対応

### 1. 操作の冪等性

- 各operationにUUIDを付与
- 重複実行を防ぐ

### 2. 操作履歴の肥大化

- 全操作を保持（許容）
- 古いスナップショットは保持せず、最新の状態のみ保持

### 3. 新規参加者の初期同期

- 全操作履歴を送信（大量通信を許容）

### 4. メッセージ削除/編集

- 論理削除のみ実装
- 削除後も編集・リアクション可能（UI上の制御は別途）

### 5. 因果関係の保証

- UUIDv7（物理時刻）だけでは不十分
  - 端末間の時計のずれ
  - 因果関係と物理時刻の不一致
- Lamportタイムスタンプで因果関係を保証
- スレッド機能など因果関係が重要な機能に対応

### 6. ノードIDの管理

- 必要無い。tie-break には uuid を使用

### 7. 操作の配信保証

- WebSocketによる中継
- ネットワーク分断時: オフライン復帰時の同期フローで解決
- 配信失敗時: WebSocketの再接続 + 同期フローで復旧

## ベクタークロックとの比較

### ベクタークロック

各ノードの論理時計を個別に追跡する方式。

```javascript
node_A: {A: 5, B: 2, C: 1}
node_B: {A: 3, B: 7, C: 1}

// node_B が node_A からメッセージ受信:
→ {A: max(3,5)=5, B: 7+1=8, C: max(1,1)=1}
```

- 因果関係の判定がより正確
- 並行操作の検出が可能
- サイズが大きい（ノード数に比例）

### Lamportタイムスタンプとの使い分け

- **Lamportタイムスタンプ**: シンプル、サイズが小さい、基本的な因果関係保証
- **ベクタークロック**: より正確な因果関係判定、並行操作検出が必要な場合

今回の設計ではLamportタイムスタンプを採用。

## その他の選択肢

### HLC (Hybrid Logical Clock)

物理時刻と論理時刻を組み合わせた方式。UUIDv7とLamportタイムスタンプの利点を統合。

### CvRDT (State-based CRDT)

- 操作ではなく状態全体を送信
- 実装が簡単だが、トラフィックが増える
- 今回は不採用
