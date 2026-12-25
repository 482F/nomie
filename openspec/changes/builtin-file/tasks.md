# Tasks

## 0. 先に確かめる

- [x] 0.1 ブラウザ (Chromium) の本体の Worker か画面で、`createImageBitmap` と `OffscreenCanvas` の JPEG で、長い辺 64 px・品質 0.6 のプレビューが 4 KiB に収まるか (写真と図の数枚)。確かめ方: 使い捨ての台本で大きさを測り、design のユーザーが判断する点の 2 に書く。収まらなければ、大きさを決め直してから進める
      (2026-12-25: 写真のような画像で約 2,200 文字、図で約 1,500 文字、乱雑な画素の正方形で 3,247 文字。どれも 4,096 文字以下)

## 1. プラグイン

- [ ] 1.1 `client-core/src/plugin/builtin/file/`: テーブル・schema・consumer・allow・operator・core (Decision 1・2・4・5)。確かめ方: builtin-file の spec の「ファイルを足す」「付け外し」「消す」のシナリオが `test` と `test:yield` で通る
- [ ] 1.2 プレビューの検査と、消せる人の判定 (Decision 1・3)。確かめ方: 「上限ちょうどのプレビュー」「大きすぎるプレビューを拒む」「足していない人が消す」「前の add が後から届く」
- [ ] 1.3 `builtinPluginDefs` に足し、形式の固定ファイル (`file/format.json`) を作る。確かめ方: `format-lock.spec.ts`
- [ ] 1.4 収束のテスト (付け外し・消す・消した後の付け外し・重なった add と作り直し・届く順。作り直しで残っている中身に使われなくなった印が付かないことも確かめる。allow を持つので、ignored になる手順 (足していない人の remove、不正なプレビュー) を入れる)。確かめ方: 収束の helper のテスト
- [ ] 1.5 2 つの端末で、足す・付ける・中身を取る・消すと中身が消える。確かめ方: 「ほかの端末に届く」「中身を取る」「消した後に届く付け」のテスト

## 2. 画面の側

- [ ] 2.1 `client-web/src/ui/file/preview.ts` (仮の置き場所): プレビューを作る関数 (Decision 3)。確かめ方: `browser-check.ts` に「画像のプレビュー」「画像でないファイル」

## 3. 文書と確かめる

- [ ] 3.1 architecture.md の「大きい中身は blob にしてログの外に置く」の状態と、「任意の record に使える汎用的な機能」に file を書く。backlog の「遅延読み込みと添付ファイル」の 3 を済みにし、「他のビルトインプラグイン」の file を直し、4 (画面) に名前の検索 (`text`) を入れることを書く
- [ ] 3.2 `pnpm run check`、変異テスト、`browser-check.ts`
