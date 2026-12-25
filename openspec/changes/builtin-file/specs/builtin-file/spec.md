## ADDED Requirements

### Requirement: ファイルを足す

ビルトインの file プラグインは、ファイルの record (名前・種類・大きさ・中身の blob の番号・プレビュー・画像の幅と高さ・付ける record の ID か null) を足す operator を持 SHALL つ。
付ける record の ID があれば、同じ operation でその record に付ける。
中身の番号は body の `lazy` の項目に入れ、consume で索引の提供者 `blobRefs` にその record の中身として登録する。
プレビューは、`data:image/jpeg;base64,` で始まる 4096 文字以下の文字列か null で、違えば operator は例外を投げ、ほかの端末から届いた operation は拒否する (ignored)。

#### Scenario: 足したファイルを読む

- **WHEN** 中身を入れて番号を得て、その番号で `add` を呼ぶ
- **THEN** `getFile` で名前・種類・大きさ・番号・プレビューを読め、`blobRefs` にその番号がある

#### Scenario: 上限ちょうどのプレビュー

- **WHEN** ちょうど 4096 文字のプレビューで `add` を呼び、別に、ちょうど 4096 文字のプレビューの `add` の operation をほかの端末から受け取る
- **THEN** どちらも記録されて applied になり、プレビューはそのまま残る

#### Scenario: 大きすぎるプレビューを拒む

- **WHEN** 4097 文字のプレビューで `add` を呼び、別に、4097 文字のプレビューの `add` の operation をほかの端末から受け取る
- **THEN** operator は例外を投げて operation は記録されず、受け取った operation は ignored になる

#### Scenario: ほかの端末に届く

- **WHEN** 端末 a が message の ID を付ける record にしてファイルを足し、端末 b がつながる
- **THEN** b の `getAttached` で、その message にそのファイルがあり、b は中身を手元に取る

### Requirement: 付け外し

file プラグインは、ファイルを任意の record (ID はただの文字列) に付け、外す operator を持 SHALL つ。(ファイル, record) の組ごとに後勝ちで (足すときに付けた組は、その `add` で比べる)、外した組も残し、遅れて届いた前の `attach` で付かない。
record の存在は検査しない。付け外しは誰でもできる。付け外しの対象のファイルがまだ届いていなければ、その operation は waiting になる。

#### Scenario: 付けて外す

- **WHEN** ファイルを 2 つの record に付け、片方から外す
- **THEN** `getAttached` は、付けたままの record にだけそのファイルを返す

#### Scenario: 届く順によらない

- **WHEN** 2 つの端末が同じ組を付けると外すを並べて行い、同期する
- **THEN** 両方の端末で、(lamport, id) の後の operation の状態になる

#### Scenario: ファイルより先に届いた付け外し

- **WHEN** `attach` の operation が `add` より先に届く
- **THEN** `attach` は waiting になり、`add` が届いた後に適用される

### Requirement: 消す

file プラグインは、ファイルを消す operator を持 SHALL つ。消せるのはファイルを足した人 (`add` の user) だけで、ほかの人の `remove` は拒否する (ignored)。
消したファイルは「消した」印だけを残し、名前とプレビューを表から消し、`blobRefs` から外し、どの record の `getAttached` にも出ず、検索にも出ない。
消したファイルへの付け外しは後勝ちのまま組に記録するが、読む口には出ない。中身は、blob の土台の「中身を消す条件」で各端末から消える (同じ中身を使うほかの record があれば消えない)。

#### Scenario: 消したファイル

- **WHEN** record に付けたファイルを消す
- **THEN** `getFile` は ID と消した印だけを返し (名前・種類・大きさ・中身の番号・プレビュー・幅と高さは無い)、`getAttached` にも検索にも出ず、`blobRefs` にその番号が無い

#### Scenario: 前の add が後から届く

- **WHEN** 同じファイルの ID の `add` が 2 つあり、端末 b にはログの順で後の `add`、それへの `remove`、前の `add` の順に届く
- **THEN** 前の `add` が届いたときに file を作り直し、`remove` の結果 (applied か ignored か) と表は、ログの順に受け取った端末と同じになる

#### Scenario: 足していない人が消す

- **WHEN** ユーザー alice が足したファイルを、ユーザー bob が `remove` する
- **THEN** その operation は ignored で、ファイルは残る

#### Scenario: 消した後に届く付け

- **WHEN** 端末 a がファイルを消し、端末 b がそれより前に付けた `attach` が、a の消した後に a に届く
- **THEN** a の `getAttached` にそのファイルは出ない

### Requirement: 手元に置く

file プラグインは、端末の部分に `keepAll()` を使 SHALL う (使うすべての中身を、取り方の設定に従って手元に置く)。

#### Scenario: 中身を取る

- **WHEN** 端末 a がファイルを足し、従量制でない回線の端末 b がつながる
- **THEN** b はその中身を手元に置き、開ける

### Requirement: 画像のプレビューを作る

client-web は、File から、画像なら長い辺を 64 px にした JPEG (品質 0.6) の data URL のプレビューと、向き (EXIF) を当てた後の元の幅と高さを作る関数を持 SHALL つ。読めない画像と画像でないファイルは、プレビューと幅と高さを null にする。4096 文字を超えたプレビューは null にする。

#### Scenario: 画像のプレビュー

- **WHEN** ブラウザで 1000×500 の PNG からプレビューを作る
- **THEN** プレビューは `data:image/jpeg;base64,` で始まる 4096 文字以下の文字列で、幅は 1000、高さは 500 である

#### Scenario: 画像でないファイル

- **WHEN** テキストのファイルからプレビューを作る
- **THEN** プレビューと幅と高さは null である
