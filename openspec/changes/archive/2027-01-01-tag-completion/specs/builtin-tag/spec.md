# builtin-tag

## ADDED Requirements

### Requirement: タグの候補

tag の core の `suggestTags(input, excludedNames, limit)` は、手元のタグのうち名前が規則の形 (`isValidTagName`) で入力に合うものを、表示に要るもの (ID・名前・表示名・色) と付いている record の数 (外した組を除く) で、最大 `limit` 件返 SHALL す。
入力とタグの名前と表示名は、`normalizeTagName` のあと本文の語と同じ規則 (`normalizeWord`) でそろえて比べ SHALL る。名前か表示名がそろえた入力で始まるタグを先に、含むタグを後に並べ、それぞれの中は付いている数の多い順、同じなら名前の順に SHALL する。
そろえた入力が空なら、すべてのタグを付いている数の多い順 (同じなら名前の順) に返 SHALL す。名前が `excludedNames` にあるタグは返さな SHALL い。operation は作らない。

#### Scenario: 前方一致を先に、付いている数の多い順

- **WHEN** 2 件に付いた `todo`、1 件に付いた `today`、3 件に付いた `my-todo`、付いていない `topic` があり、`To` で候補を引く
- **THEN** `todo` (2)・`today` (1)・`topic` (0)・`my-todo` (3) の順に返る

#### Scenario: 表示名とかなで引く

- **WHEN** 表示名を `Design` に変えた名前 `dsgn` のタグと、名前 `カタカナ` のタグがあり、`des` と `かた` で候補を引く
- **THEN** `des` では `dsgn` が、`かた` では `カタカナ` が返る

#### Scenario: 空の入力と除く名前と上限

- **WHEN** 付いている数の違うタグが 3 つあり、`#` で、除く名前に最も多いタグを入れ、上限 1 で候補を引く
- **THEN** 2 番目に多いタグだけが返る
