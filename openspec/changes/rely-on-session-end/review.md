# Review

## 結論

直してから進める。Decision 2 は、`createWorkspaceOnServer` の `TypeError` を根拠にしている。しかしこの `TypeError` は、Decision 1 で「起こりうるか確かめていない」とした隙間でしか起きない。proposal と design はこれを「今ある不具合」として書いているので、ユーザーは Decision 2 の規模 (新しいモジュール、lint、`eslint.config.ts` からの読み込み) を、その誤った前提で承認することになる。直すのは記述だけで、判断は変えなくてよい。

ほかの前提は、作業ツリーの複製で走らせて確かめた。

- nomie の打ち切り (AbortSignal と `disconnect` のリスナ) を外しても、テストは全 532 件が `test` と `test:yield` の両方で通る
- 自身の切断は `SessionEndedError` で決着する
- 3.1 のシナリオでは、今のコードで P が要求を 2 回受ける
- 1.2 のテストは、Decision 1 の分岐を消しても通る
- lint の試作は、今のコードの 14 か所を見つける。見つけた箇所は、Context に挙げた 4 か所に収まる

## 指摘

### Decision 2 の根拠の `TypeError` は、Decision 1 で未確認とした隙間でしか起きない。proposal と design は、確かに起きる不具合として書いている

- 根拠:
  - `TypeError` を確かに起きる不具合として書いている箇所:
    - proposal の Why:「段階の間で終わると `TypeError` になる」
    - design の「破れていた不変条件」:「`TypeError` (`c2c.createWorkspace is not a function`) で reject する」
    - Decision 2 の、採る理由と案 A との比較も、これを前提にしている
  - `createWorkspaceOnServer` の「段階の間」は、`loginServer` の応答が解決してから `c2c.createWorkspace` を引くまで (`client-core/src/workspace.ts:473-476`)。この区間はマイクロタスクだけでつながる。経路は次のとおり:
    - `pinipi/server/src/communicator/session.ts` の `settle` から `request`
    - `tsutil/src/rpc/index.ts` の `unwrap`
    - `pinipi/client/src/communicator/interface.ts` の `loginServer`
  - そのため、物理接続の `close` (別のタスクで届く) はこの区間に入れない。入りうるのは、Decision 1 の「前提」と同じく、同じ受信の塊の中で続けて処理されるメッセージだけ
  - 作る関数の接続はワークスペースにログインしない。成功した `loginServer` の後に、サーバがこの接続へ `disconnect` を送る経路は無い:
    - `pinipi/server/src/controller.ts:92-111` の `loginServer` は、失敗したときだけセッションを終える
    - ワークスペースの削除とパスワードの変更は、そのワークスペースのクライアントだけを終える
    - サーバの側にタイムアウトは無い
  - 残る経路は 1 つだけ。URL ごとに共有する物理接続に、別のセッションの形の不正なメッセージが続けて届き、マイクロタスクの順の競争に勝つ場合
  - 実際にタスクの境をまたぐのは、テストの helper の `connect` だけ。`test/src/helper/c2c.ts:173` の `createOnce` が、並行に join した別の端末の `createWorkspace` の応答を待つ。この間にその端末の接続を終えるテストは無い
- 確かさ: 確かめた。コードを読んだ。隙間を起こして走らせてはいない
- 放置した場合:
  - ユーザーは、今ある不具合を直すためとして、新しいモジュールと lint の項と `eslint.config.ts` からの読み込みを承認する
  - 実際の根拠は「`await` の後に communicator から接続中だけのメンバを引く書き方」という種類で、今の箇所で実害が出る経路はほぼ無い
  - 作業ディレクトリの CLAUDE.md の差し戻しの記録 (2026-11-17。効果を確かめずに勧めた) と同じ形になる
  - 直し方: proposal の Why と design の「破れていた不変条件」に、起きる条件 (Decision 1 と同じ隙間、テストの helper の `createOnce` の待ち) を書く。Decision 2 を採る根拠は、書き方の種類と、次にタスクの境を挟む書き方をしたときに型検査が通ること、と書く

## ユーザーが判断すべきなのに、design に載っていない点

無い。

## 確かめられなかったこと

- Decision 1 の「応答の後、続きの前」に接続が終わることが、Node とブラウザで実際に起こりうるか。順を決めて起こすサーバを作っていない
- ブラウザで、サーバが socket を壊したときに `close` が届くか
- tasks 3.2 の形 (`request` の中で、外れた ally なら送らずに止める) で 3.1 のテストが通るか (P が 1 回だけ受けるか)。試したのは、nomie の打ち切りを外した形だけ
- tasks 3.3 (複製の pinipi で `end()` の reject を外すと、1.3・1.4・ally が離れるテストが落ちる) は走らせていない。コードを読んでの推測にとどまる
- lint の最終的な設定の組 (`operateAs` の項と同じ規則にまとめる形) は試していない。試作では c2c の項を後ろに足し、そのため `operateAs` の検出が消えた。tasks 2.2 が挙げている置き換えの危険は、実際に起きる
