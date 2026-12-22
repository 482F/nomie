nomie is knowledge management client (and server)

## dev

### setup

pinipi と tsutil を兄弟ディレクトリに置き、それぞれ依存を入れる。

```
<dir>/
  tsutil/
  pinipi/
  nomie/
```

```sh
nix develop  # node 24 / pnpm / osv-scanner / fd / openspec
(cd ../tsutil && pnpm install)
(cd ../pinipi && pnpm install)
pnpm install
```

### check

```sh
pnpm run check  # type-check, test, lint
pnpm run scan:deps  # look up the locked versions in OSV (malicious ones have a MAL- id)
```

### run client-web

```sh
pnpm --filter @nomie/client-web run dev
```

### sync PCs on the LAN

同じ LAN の PC どうしで、1 台で動かす中継サーバを通して同期する (2026-12-16 に決めた当面の形。`document/backlog.md` の [4] の「中継サーバの配置」)。
証明書は使わない。どの PC も画面を自分の `localhost:35942` で開き (LAN の IP の http では暗号・ロック・OPFS が使えない)、
中継サーバには `ws://` でつなぐ。

1. 中継サーバを置く PC で、`../pinipi` の readme の「run server」に従って `.env` を作る。`SERVER_HOST="0.0.0.0"` にして、
   OS のファイアウォールで `SERVER_PORT` (既定 25891) を LAN の中からだけ通す。WSL2 の中で動かすときは、LAN から WSL2 に届く設定 (ミラーモードなど) が別に要る
2. `pnpm --filter @pinipi/server run run` (`../pinipi` で) で動かし続ける。pinipi は、各 PC の nomie が使うのと同じコミットにそろえる。
   ほかの PC から `curl -i http://<中継サーバの PC>:25891/` を送り、`426 Upgrade Required` が返ればポートは届いている (返らなければファイアウォールか待ち受けるアドレス)
3. 各 PC で setup をして client-web を動かし、ワークスペースを作る・開くフォームのサーバの URL に `ws://<中継サーバの PC>:25891` を入れる。
   保存した登録の URL を後から変える口はまだ無い (`document/backlog.md` の「次に作る順」の 1) ので、変わらない名前を使う:
   その PC のホスト名 (`<名前>.local` が引ければ) か、ルータで固定した IP。
   画面の URL のサーバの区間から開いたときのフォームの既定は `wss://` なので、`ws://` に直す

LAN を流れる中継サーバとの通信は暗号化されない (サーバのパスワードとワークスペースにログインする値が平文で流れる。メッセージの本文は暗号化される)。
信頼できない LAN では使わない。

確かめていないこと:

- `http://localhost` の画面から `ws://<LAN の IP>` につなげるか (ブラウザの mixed content と Local Network Access の扱い)。
  つながらないときは、ブラウザの開発者ツールのコンソールにその理由が出る

### add workspace

1. `<workspace>/package.json` と `<workspace>/tsconfig.json` を既存のワークスペース (例: `client-core/`) からコピーし、name を変える
2. `pnpm-workspace.yaml` の packages に追加する
3. ルートの `tsconfig.json` の references に追加する
4. 他のワークスペースから使う場合は、使う側の package.json に `"<name>": "workspace:*"` を追加する

### design

- 全体像と設計判断: `document/architecture.md`
- 未着手の機能と未決事項: `document/backlog.md`
- 実装済みの振る舞いの仕様: `openspec/specs/`

変更は OpenSpec の change として進める (`CLAUDE.md` を参照)。
