# Review

## 結論

直してから進める。前の回の指摘 (workspace-handle の `password` の段階、`updated` の `local`、識別子の検査、`settings === null` から導くこと) は design・spec・tasks に入っている。
残る重い点は、Decision 1 の手順 3 が「作る間に閉じた」を断ると書いており、判断する点の 1 (「閉じるときは決着を待つので、この入り口にならない」) と local-workspace のシナリオ「作る間に閉じる」と食い違うこと。
もう 1 つ、判断する点の 1 の「閉じるときは待つ」は web 版のタブを閉じる・再読み込みと Android のアプリの終了には当たらない。これはユーザーに見せる文を直す必要がある。

## 指摘

### 手順 3 が「閉じた」を断るので、「作る間に閉じる」でつながる行にならない。`pending` に数える単位も決まっていない

- 根拠: design.md の Decision 1 の 3 は「もう一度 1 の検査をする (作る間に外された・閉じた・別の `connectLocal` でつながった・同じキーが現れた、を断る。どれもサーバに作ったワークスペースは残る)」。
  一方、判断する点の 1 は「作る間に本体を閉じる…ときは、作る要求の決着 (最大 30 秒) を待ってから閉じるので、この入り口にならない」とし、
  `specs/local-workspace/spec.md` のシナリオ「作る間に閉じる」は「閉じ終わる前に作る要求が決着し、作れていれば登録の行はつながる行で、用意し直すとつながる項目として開く」。
  手順 3 が閉じた印 (`closing`) を見て断れば、行はつながないまま残り、判断する点の 1 がいう行き止まりに入る。
  さらに、端末の層の `close` は閉じ始めた時点の `pending` の写しだけを待つ (`client-core/src/terminal.ts:995` の `await Promise.allSettled([...pending])`)。
  手順 2 と手順 3 を別々に `trackPending` すると (design は 2 で「`pending` には入れる」、3 で「`pending` に数えて」と分けて書いている)、閉じ始めた後に加わる手順 3 の promise は待たれず、
  `close` が項目を一覧から除き (`terminal.ts:996-1000`)、端末固有の DB を閉じるのと、手順 3・4 が競る (`openedEntry` の `WorkspaceClosedError` か、閉じた DB への書き込みの失敗)。
  前例の `changeConnection` は、列に入る前の呼び出しの時点で全体を 1 つの promise として `trackPending` している (`terminal.ts:901-903`)
- 確かさ: 文書の食い違いは確かめた。`close` が写しだけを待つことはコードで確かめた。実装が 2 つに分けるかは推測
- 放置した場合: design どおりに実装すると、spec のシナリオが落ちるか、テストを合わせるために判断する点の 1 の約束 (web 版の引き継ぎでは行き止まりにならない) が黙って崩れる。
  直し方: 手順 3 の断る条件から「閉じた」を外し (閉じた後に呼んだ `connectLocal` は入口の `assertOpen` で断る)、`connectLocal` の全体を 1 つの promise として `pending` に入れる、と書く

### 判断する点の 1 の「閉じるときは待つ」は、web 版のタブを閉じる・再読み込みと、Android のアプリの終了には当たらない

- 根拠: 待つのは `terminal.close()` が呼ばれる道だけ。web 版で `close` を呼ぶのは引き継ぎの `stepDown` (`client-web/src/host.ts:270-283`) だけで、ページを閉じる・再読み込みするときは本体の Worker がページと一緒に終わり、`close` は呼ばれない
  (`client-web/src/` に、外枠で `beforeunload`・`pagehide` を見るコードは無い。`grep -rn beforeunload client-web/src` は `ui/note/NoteView.vue` だけ)。
  Tauri の PC 版で待つのは、最後の画面のウィンドウを閉じて Rust が本体に `Close` を送る道 (`client-tauri/src-tauri/src/data_folder.rs:296-312`)。Android 版の 1 つのウィンドウ (`main`) は、アプリを終えると Worker ごと終わる。
  判断する点の 1 は、これらを「アプリが落ちた」とだけ書き、「アプリを閉じる」は待つ側に挙げている
- 確かさ: コードの道は確かめた。ページを閉じたときに専用の Worker が終わるのはブラウザの仕様どおりと見ている (動かしてはいない)
- 放置した場合: ユーザーは「タブを閉じる・再読み込み・アプリを終える」は安全と読んで承認するが、web 版でつなぐのを待つ間に再読み込みすると、その名前でそのサーバにつなげなくなる。
  判断する点の 1 に、どの操作が待ち、どれが待たないかを書き分ける (web 版は、作る間だけ `beforeunload` で止める前例が `NoteView.vue` にある)

### local-workspace の spec は「`changeConnection` と同じ列で 1 つずつ行う」とし、design は作る要求を列の外に置く

- 根拠: `specs/local-workspace/spec.md` の「つながないワークスペースをサーバに作ってつなぐ」は「`changeConnection` と同じ列で 1 つずつ行う」。
  design.md の Decision 1 の 2 は「この待ちは、`changeConnection` の列 (`changing`) の外に置く (…ほかの項目の設定の変更を最大 30 秒止めないため)」で、列に入るのは手順 3 から
- 確かさ: 確かめた
- 放置した場合: spec から書いたテスト (作る間に、ほかの項目の `changeConnection` が待たされる、など) と実装が食い違う。spec の文を「行の書き換えは `changeConnection` と同じ列で行う」に合わせる

### terminal の spec の「本体の端末の層を閉じる」と「一覧の変化の event」に `connectLocal` が無い

- 根拠: `openspec/specs/terminal/spec.md:162` は「変えた」の event を出すのを `changeConnection` のときとし、`:305-311` は `close` が待つのを `open`・`remove`・`changeConnection`、閉じた後に失敗するもの・画面の側で本体に送らずに失敗するものを同じ 3 つ (と `createWorkspaceOnServer`) に限る。
  この change の specs に terminal の差分は無く、local-workspace の要件が「閉じるときは、作る要求の決着を待つ」とだけ書く
- 確かさ: 確かめた
- 放置した場合: archive の後、terminal の spec を読むと `close` は `connectLocal` を待たず、閉じた後の `connectLocal` の扱いも書かれていない。上の 1 つ目の指摘の決め方が spec に残らない

### 「作る要求を止めておいて通す」テストの道具が tasks に無い

- 根拠: local-workspace のシナリオ「作る間に外される」「作る間に閉じる」は、作る要求を止めてから通す。
  test の helper の `startTcpRelay` は `stall` (止めるだけ。`test/src/helper/terminal.ts:175-178`・`224`) しか持たず、通し直す口が無い。保存先の門 (`gate`) は DB の文を止めるもので、サーバへの要求は止められない。
  tasks の 1.2 は「確かめ: … 外された・用意し直し」とだけ書き、道具を足すことを挙げていない
- 確かさ: 確かめた
- 放置した場合: 実装の途中で、待ち時間に頼るテストか、`connectLocal` に試験用の差し込み口を足すことになり、`../CLAUDE.md` の「実装の途中で止める」(待ち時間の追加・design に無い判断) に当たる。tasks 1.2 に道具 (止めて通せる中継) を足しておく

### architecture.md の「試す用のワークスペース」の記述が tasks 3.1 の更新に入っていない

- 根拠: `document/architecture.md:639-640` は「試す用のワークスペース: …接続を始めず…。プラグインの試しを本物のワークスペースで行わないため」。この change は接続を始められるようにし、理由 (本物で試さない) も変える。tasks 3.1 は「ワークスペースの識別子」の節に足すことだけを挙げる
- 確かさ: 確かめた
- 放置した場合: architecture.md に、実装と食い違う判断と理由が残る。3.1 に、この行を直すことを足す

## ユーザーが判断すべきなのに、design に載っていない点

- web 版でタブを閉じる・再読み込みする、Android でアプリを終える、OS を終えるときは、作る要求を待たないので、作る要求が届いた後なら、その名前でそのサーバにつなげなくなること (上の 2 つ目の指摘)。
  判断する点の 1 は今、これらを「アプリが落ちた」に含め、「アプリを閉じる」は待つ側に書いているので、ユーザーは安全な操作と読む

## 確かめられなかったこと

- 開いたまま接続を始めたハンドルが、最初から接続するハンドルと同じに振る舞うこと (design のいちばん自信の無い点)。
  c2c・operationSync・中身の同期を、つながないハンドルでも同じに作ること (`client-core/src/workspace.ts` で `local` を見るのは状態の初期値・`settings`・`runConnection` を始めるか・`reconnectWith` だけ) はコードで確かめた。動かしてはいない
- 作る要求の上限 (30 秒) を過ぎた後の決着の速さ。`createWorkspaceOnServer` は上限で signal を中断するが、`attempt` の注釈 (`workspace.ts` の「pinipi の connect の決着を待ってから終わる (導出は途中で止まらず…)」) のとおり導出の途中なら、`close` の待ちは 30 秒より延びうる
- Android のバックグラウンドの同期の枝 (この作業ツリーに無い) が、`local://` の行と、つないだ後の行をどう扱うか
- Tauri の PC 版で、別の窓が `~<ID>` の画面を出したまま一覧でつないだときに、置き換え (`replace`) が画面の状態を保つか
