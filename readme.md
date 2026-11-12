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
nix develop  # node 24 / pnpm / fd / openspec
(cd ../tsutil && pnpm install)
(cd ../pinipi && pnpm install)
pnpm install
```

### check

```sh
pnpm run check  # type-check, test, lint
```

### run client-web

```sh
pnpm --filter @nomie/client-web run dev
```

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
