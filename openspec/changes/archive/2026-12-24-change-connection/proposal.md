# Proposal

## Why

保存した登録のサーバの URL とパスワードを変える口が無い。変えるには登録を外して開き直すしかなく、
外すとワークスペース DB を消すので、ほかの端末に届いていない operation を失う。

次の場面で要る。

- 中継サーバを移す (今は LAN の PC に置き、後で VPS に移すつもり。`document/backlog.md` の [4] の「中継サーバの配置」)。URL と、多くはサーバのパスワードが変わる
- 開くときに URL かパスワードを間違えた。その間に書いた operation は、この端末にしか無い
- 誰かがワークスペースのパスワードを変えた (`document/architecture.md` の「メンバーを外すときはパスワードを変える」)

## What Changes

- 端末の層に、開いた項目の保存した接続の設定 (サーバの URL・サーバのパスワード・ワークスペースのパスワード) を変える口 `changeConnection` を足す。
  端末 DB の登録を書き換えてから、開いているハンドルをそのまま使って、新しい設定ですぐに接続し直す。
  登録・actorId・ワークスペース DB・画面の状態は変わらない
- 接続し直さない失敗 (パスワードの間違いなど) のあとも、設定を変えれば接続し直す
- 一覧 (`#/`) の項目に「接続の設定」を足し、フォームで変える
- ワークスペースのログインの失敗の文言に、ワークスペースがサーバに無い場合があることを足す

## backlog の未決事項をどう決めたか

`document/backlog.md` の「次に作る順」の 1 の「保存した接続の設定 (URL・名前・パスワード) を入れ直す口と、登録のプラグインの名前を足す口」:

- URL とパスワード: この change で作る
- 名前: 入れない。pinipi に名前を変える機能は無く、名前が違えば別のワークスペースになる (鍵の導出にも入る)
- 登録のプラグインの名前を足す口: 入れない (目的が別で、ビルトインのプラグインを足すときに要る)

[4] の「保存したパスワードを入れ直す画面 (pinipi 側の、パスワードを変える change が先に要る)」: この change で作る。
pinipi の側は 2026-11-14 に済んでいる (`changeWorkspacePass`)。サーバのワークスペースのパスワードそのものを変える画面は入れない (design の「ユーザーが判断する点」の 2)。

[1] の「識別子の不一致から進む手段」: 入れない (同 1)。中継サーバの DB が無くても別のサーバに移れる手段は、別の change で必ず作る (時期は未定)。

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `terminal`: 保存した接続の設定を変える口、一覧の変化の event に「変えた」を足す、閉じるときに途中の変更を待つ
- `workspace-handle`: 接続の設定を替えて接続し直す。ハンドルはサーバの URL を持たない (一覧の項目が持つ)
- `ui-shell`: 接続の設定を変えるフォーム

## Impact

- `client-core/src/workspace.ts`・`terminal.ts`・`terminal-channel/` (`type.ts`・`serve.ts`・`connect.ts`)
- `client-web/src/shell/` (`EntryItem.vue`・新しい `ConnectionForm.vue`・`WorkspaceHeader.vue`・`WorkspaceForm.vue`・`labels.ts`)
- `test/src/client-core/`・`test/src/client-web/shell/`・`client-web/scripts/browser-check.ts`
- `readme.md` (中継サーバを移す手順)
- pinipi・tsutil・vueutil・保存するデータの形式 (端末 DB の表の列)・通信の形式は変わらない
