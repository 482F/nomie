# 点検の指摘への対応

## 1 回目 (review-round1.md)
- 境の `updated` が `local` を運ばない → 直した (Decision 2b。`updated` に組で載せる)
- workspace-handle を MODIFIED にしていない → 直した
- `startConnection` を `TerminalHandle` から外す記述が無い → 直した
- 「開いた画面を閉じずに」は web 版の今の画面では起きない → 直した (Goals とシナリオを「控えた URL を開く」に)
- 外す確認と保存の持続が使い捨ての前提のまま → 外す確認の文言を変える。persist() は変えない。判断する点の 3 に載せた
- 作る要求を `changing` の列で待つ → 直した (列の外で待つ)
- `LocalWorkspaceError` の意味が逆 → 直した (`AlreadyConnectedError` を足す)

## 2 回目 (review-round2.md)
- workspace-handle の MODIFIED が `password` の段階を消す → 直した (os-secret-store の版を元にした。user-plugins の差分の同じ食い違いも直した)
- 作る途中に閉じると行き止まり → `close` が `connectLocal` を待つようにし、残る入り口を判断する点の 1 に並べた。暗号文は作る前に作る
- 識別子を持たないことを確かめない → 直した (`hasWorkspaceId` で作る前に断る)
- 「つながない」が 3 か所 → `settings === null` から導く。つないだ後に設定を替えるシナリオを足した
- ユーザーのプラグインの記録が配られる → 判断する点の 3 に載せ、フォームに名前を出す

## 3 回目 (review-round3.md)
- 手順 3 が「閉じた」を断ると書く → 直した (閉じ始めても断らず、書いてから閉じる。`connectLocal` 全体を呼んだ時点で pending に数える)
- 「閉じるときは待つ」がタブを閉じる・再読み込み・Android の終了に当たらない → 判断する点の 1 に足した
- local-workspace の spec の「同じ列」→ 直した
- terminal の spec の「閉じる」「一覧の変化」→ tasks 3.0 に足した
- 作る要求を止めて通す道具 → tasks 1.0 に足した
- architecture.md の「試す用」の行 → tasks 3.1 に足した
- 3 回目の後は言い回しと tasks の直しだけなので、読ませ直していない
