# Tasks

## 1. helper

- [x] 1.1 `test/src/helper/convergence.ts` を、端末の組 (`runSession`) と片方向の送りの上に直す。確かめ方: `convergence.spec.ts` (ビルトインと helper) が、固定ファイルを変えずに通る
- [x] 1.2 届ける順に `rebuild` を足す。確かめ方: consumer が DB の外に状態を持つプラグインで、`rebuild` だけが違反になる
- [x] 1.3 `test/src/helper/generated-convergence.ts` に `defineCommands`・`runSequence`・`checkGeneratedConvergence`・`describeSequenceFailure` を足す。
      確かめ方: `generated-convergence.spec.ts` (届く順で結果の変わる consumer を、手書きの fixture は見逃し、自動生成は見つける。再現・縮め方・環境変数・拒否と例外)
- [x] 1.4 作り直しの区切りと waiting の周のテストを `plugin-runtime.spec.ts` に足す。確かめ方: それぞれを壊す変異で落ちる

## 2. ビルトインの commands

- [x] 2.1 tag・message・user の commands と、`builtinCommands` の一覧。確かめ方: 既定の列がすべての type の applied と ignored を含むテスト、型検査
- [x] 2.2 変異を入れて、手書きの fixture が見逃すものを見つけることを確かめる (design の「確かめたこと」)

## 3. 仕上げ

- [x] 3.1 `pnpm run check` を通し、増えた時間を測る
- [x] 3.2 CLAUDE.md・`document/architecture.md` の「収束のテスト」・`document/backlog.md` (「守る仕組みの監査」の 4、「許可 (allow) の規則と収束のテスト」、[2] の 5) を今の状態に合わせる
