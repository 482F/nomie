# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。

## 1. テストの仕組み

- [x] 1.1 test のワークスペースに `vue` (client-web と同じ範囲) と `@nomie/client-web` (`workspace:*`) を足す。`pnpm why vue` (test と client-web) で、両方が同じ版の 1 つの実体に解決されることを確かめ、結果をこのタスクの下に書く。
      同じ実体にならなければ、ここで止めて報告する (inject が効かない)
      - 結果: test と client-web の `node_modules/vue` は、どちらも `node_modules/.pnpm/vue@3.5.28_typescript@5.9.3/node_modules/vue` に解決する (同じ実体)。
        test の型検査は client-web の宣言ファイルを読むため、client-web に `tsconfig.workspace.json` (宣言ファイルを出す) と package.json の exports を足した
- [x] 1.2 `test/src/helper/vue.ts` に、`createRenderer` に DOM の代わりの最小の木を渡したアプリで部品を mount する関数を置く (Decision 4)。
      確かめ: `test/src/helper/vue.spec.ts` で、入れ子の provide/inject・ref の変化の反映・部品が外れたときの `onScopeDispose` を確かめる (node の環境のまま)
- [x] 1.3 lint: test から client-web の `src/terminal.ts`・`src/host.ts`・`src/main.ts` を import しない。`client-web/src` で `terminal.ts` を import するのは `src/main.ts` だけ (確認用のページは今の別の設定のまま) (Decision 1・4)。
      確かめ: それぞれに違反する import を一時的に書くと `pnpm run lint` が落ち、消すと通ること (spec ui-workspace の「部品が端末の層の module を import する」)
      - 結果: test の `@nomie/client-web/src/main.ts` と `../../../client-web/src/host.ts`、`client-web/src/workspace/` の `../terminal.ts` がそれぞれ落ち、消すと通った

## 2. 境の知らせをまとめる

- [x] 2.1 `client-core/src/terminal-channel/serve.ts` で、知らせを溜める時点で JSON の値か検査し、その時点でつないでいる通り道ごとの列に溜め、マイクロタスクで 1 つのメッセージ (知らせの配列) にして送る。
      応答を送る前にその通り道の列を先に送る。`sendState` は状態と閉じたことを 1 つのメッセージで送る。`end` は列と最後の知らせを同期的に送ってから resolve する。
      `type.ts` の `HostMessage` の知らせの形を配列にし、`connect.ts` は配列の知らせをすべて写してから event を順に出す (Decision 5)。
      確かめ: spec terminal の「閉じる途中の状態を見せない」「閉じた後につないだ通り道」「知らせを溜めている間につないだ通り道」「応答より前の知らせ」、
      `end` が resolve した時点で最後の知らせを送り終えていること (通り道の `postMessage` を包んで数える)、JSON の値でない知らせ 1 つが同じメッセージの他の知らせを捨てないこと、
      既存の「知らせの順」(`test/src/client-core/terminal-channel.spec.ts`・`terminal.spec.ts`)。
      新しいシナリオは、直す前に落ちることを確かめてから直す
      - 結果: 直す前に「閉じる途中の状態を見せない」と「閉じた後につないだ通り道」が落ちた。「溜めている間につないだ通り道」と `end` のテストは直す前から通る (誤った直し方を落とすためのもの)。
        JSON の値でない知らせは、今の公開の経路では作れない (incompatibleAlly の version などは本体の側で null にしてから知らせる) ので、テストを書かず、溜める時点で知らせごとに検査する実装にした

## 3. 渡す口と composable

- [x] 3.1 `client-web/src/workspace/` に、`installTerminal`・`useTerminal`・`provideWorkspaceId`・`useWorkspace` を置く (Decision 1〜3)。リスナは `addEventListener` の返す `abort` で明示的に外す。
      確かめ: spec ui-workspace のすべてのシナリオのテスト (`test/src/client-web/workspace/use-workspace.spec.ts`。端末の層は `setupTerminal`、開けなかった項目は `setupFileTerminal` で DB を消して用意し直す、
      リスナの数は渡す端末の層の `addEventListener` を包み、返す `abort` が呼ばれた数と比べて数える)。状態の型は `assertIsNotAny` で確かめ、`ready` の公開面が定義の組の型であることを `@ts-expect-error` で確かめる
- [x] 3.2 変異: `changed` の識別子の比較・`closed` の扱い・識別子の変化への追従・リスナを外すこと・`terminalClosed` を先に決めること・自分で provide した部品の検査 (provide が先・use が先のそれぞれ)・境でまとめること・すべて写してから event を出すこと・通り道ごとの列にすること、をそれぞれ外すとテストが落ちることを確かめて戻す。
      確かめ: 外したときに落ちたテストの名前をこのタスクの下に書く
      - changed の識別子の比較 (`===` を `!==`): 「端末の層でワークスペースを外すと、notFound になる」「一覧に後から加わった識別子は、notFound から ready になる」
      - closed の扱い (リスナを消す): 「本体の端末の層が閉じると (end)、terminalClosed になる」
      - 識別子の変化への追従 (watch を消す): 「識別子の ref を変えると、そのワークスペースの状態になる」「一覧に後から加わった識別子は、…」
      - リスナを外すこと: 「部品が外れると、端末の層に足したリスナを外し、状態は変わらない」
      - terminalClosed を先に決めること: 「本体の端末の層が閉じると (close)」「(end)」「同期的な watch にも途中の状態 (notFound) が見えない」
      - 自分で provide した部品の検査: provide が先・use が先のそれぞれ、同じ名前の (provide してから useWorkspace)・(useWorkspace してから provide)
      - 境でまとめること (すぐ送る): 「項目を除いた event のリスナの中で、画面の側はすでに閉じた状態」「同期的な watch にも途中の状態が見えない」
      - すべて写してから event を出すこと (写すごとに出す): 同じ 2 件
      - 通り道ごとの列にすること (1 つの列を送る時点の通り道すべてに配る): 「本体で開いた同じ同期的な処理の中でつないだ通り道には、…」
      - `end` で列を同期的に送ること: 外しても落ちない。溜めたときに queueMicrotask した送る処理は、`end` の promise の決着より先に走るため (今も送り終えてから resolve する)。
        同期的に送るのは、溜め方を変えたときにこの順が崩れないようにするため

## 4. 動作確認のページ

- [x] 4.1 `client-web/src/main.ts` で端末の層を待ってから Vue のアプリを作り、`installTerminal` で渡す。つなぐ処理の失敗は今の `App.vue` と同じくコンソールに出す。
      `App.vue` は `useTerminal` で見本のワークスペースを探すか開いて識別子を provide し、子の部品が `useWorkspace` で tag の operator を呼んで core で読み、結果をコンソールに出す (今と同じ出力)。
      確かめ: `pnpm --filter @nomie/client-web run build` (vue-tsc の型検査を含む) が通ること、`node client-web/scripts/browser-console.ts --wait-for tagSample` が成功すること
      - 結果: build は通った。browser-console は `tagSample {"name":"tagSample","color":"lightblue", …}` を出して成功した
- [x] 4.2 `node client-web/scripts/browser-check.ts` (web-host のシナリオ) がすべて通ること (動作確認のページと境のメッセージを変えたため。引き継ぎのシナリオが境のまとめを通る)
      - 結果: all passed (競合は各 10 回)

## 5. 仕上げ

- [x] 5.1 `pnpm run check` が通ること
      - 結果: 通った (test 659 件、SQL_YIELD=1 でも 659 件)
- [x] 5.2 `document/architecture.md` の「DI と Vue」(状態、「識別子だけを渡す」の書き直し) と「画面と本体を分ける」(知らせをまとめること)、`document/backlog.md` の [3] の 4 (1 が済んだこと、DOM を使わないテストの仕組みを置いたこと。DOM のテストは `ui-shell` に残す)、
      `CLAUDE.md` の構成 (client-web の `src/workspace/`) とテスト (`test/src/client-web/`、`test/src/helper/vue.ts`) を直す。
      確かめ: `grep -n "provide/inject" document/architecture.md document/backlog.md` で、未実装と書いた箇所が残っていないこと
- [x] 5.3 `openspec validate ui-workspace --strict` が通り、archive する
