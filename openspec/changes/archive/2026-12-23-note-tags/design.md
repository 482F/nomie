# Design

## ユーザーが判断する点

1. **他のユーザの message にもタグを付け外しできる。** tag の `attach` と `detach` には今も許可の検査 (allow) が無く、誰でもどの record にも付け外しできる (builtin-tag の「タグの付け外しの operation」)。
   この change は画面にその操作を出すので、`bob` が `alice` の message のタグを外せるようになる。タグは整理のための共有の印とみて、今の規則のまま出すことを勧める。
   投稿者だけに限るなら、tag の allow に「record の持ち主」を問う口が要り (tag は message を知らない)、限る前に付け外しした operation は作り直しで ignored になる
2. 付け外しはその場で operation にする (保存のボタンを待たない)。本文の編集中でもタグは付け外しできる。本文の保存とは別の operation なので、片方だけ届くことがある

戻せる判断: 入力欄の置き場所 (タグの並びの後)、Enter で確定する形 (投稿欄と同じ)、ログインしていない間は出さないこと。

## Decisions

### Decision 1: 名前でタグを付ける口

tag の `attach-by-name.ts` に `addTagByName(tag, { name, displayName }, recordId)` を置く。引数の `tag` は tag の公開面 (`core.getTagByName` と、operator の `saveTag`・`initDisplayName`・`attach`)。
手元にその名前のタグが無ければ `saveTag` (色は空)・表示名が名前と違えば `initDisplayName`・`attach` を、この順に別々の operator として呼ぶ。名前か表示名が規則に合わなければ、何も呼ばずに例外を投げる。
外すのは tag の `operator.detach(tagId, recordId)` を画面が直接呼ぶ (note の UI プラグインは tag を宣言している)。

- 比べた案: message の operator `addTags(messageId, tags)` に、投稿と同じく `attachTagByName` の operation を混ぜて返す (1 回の operator で記録と consume が 1 つのトランザクションになる)。
  operation の関数は schema の type と 1 対 1 (定義の検査が拒む) で、message の operation でない関数は置けない。置くには message に新しい operation の type か、
  operation を返さない operator の仕組みが要り、どちらも形式か定義の約束を変える
- 受け入れること: 3 つの operator は別々のトランザクションになる。`saveTag` の後で失敗すると、どの record にも付いていないタグが残る (害は無く、次に同じ名前で付ければそのまま使う)。
  architecture.md の「複数の operator の呼び出しをまとめるトランザクションは作らない」に沿う (受け取る側でも 1 件ずつ適用される)
- 考え直す条件: 付け外しと一緒に別のプラグインの操作も不可分にしたい場面が出たとき (operation を返さない operator の仕組みを考える)

### Decision 2: 画面

- 付いているタグは今どおり `#表示名` のリンクで並べ、付け外しできるときは各タグに外すボタン (×、読み上げは「#表示名 を外す」) を添える。押すとすぐ `detach` を呼ぶ
- タグの入力欄 (「タグを付ける」) は、変換中でない Enter で入力を名前と表示名に変え (`toTagInput`)、名前が空か既に付いていれば何もせず、そうでなければ `addTags` を呼んで欄を空にする
- 呼んでいる間は付け外しの操作を止める (重ねて呼ばない)。失敗したら理由を出す
- 入力欄の確定は `addTagByName` を呼ぶ。付けたタグは watch で読み直して並ぶ (画面で先に足さない)
- `TagChip` に外すボタンを添える引数を足す (投稿欄の並びは `UiChip` を直接使う今のまま)

## Risks / Trade-offs

- 他のユーザがタグを外せる (ユーザーが判断する点の 1)
- architecture.md の「付け外しの連打は、保留中の状態を持つ汎用の composable でまとめる」は作らない。呼んでいる間は付け外しの操作を止めるだけで、付けてすぐ外すと 2 つの operation が残る。
  考え直す条件: 付け外しを連打する画面 (既読の印や絞り込みのチップなど) を作るとき
- 守る仕組み: `addTagByName` のテスト (手元に無いタグ・あるタグ・表示名・規則に合わない名前)、note の DOM のテスト (付ける・外す・ログインしていない・削除済み)、browser-check の note の場面
