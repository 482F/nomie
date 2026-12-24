## MODIFIED Requirements

### Requirement: 実行時の作り直し

consumer が `RebuildRequiredError` を投げると、plugin-runtime は、受信した operation の適用 (再試行を含む) では、その operation の consume による変更だけを取り消し、
その周の適用を確定した後に、同じ排他の中でそのプラグインを作り直 SHALL す。
同じ周の残りの operation のうち、そのプラグインのものは、作り直しで状態が決まるので consume しない。ほかのプラグインの operation の適用は続ける。
作り直しの手順 2〜3 の中で投げたら、その operation は broken とする (作り直しを繰り返さない)。手元の operator では、ほかの例外と同じく全体をロールバックして reject する。
allow が `RebuildRequiredError` を投げたら、ふつうの例外として扱う (受信では broken、`can` では reject)。
`RebuildRequiredError` は `WaitingError` と同じくクラスとして export する。

#### Scenario: 前の operation が後から届く

- **WHEN** mallory の `post` と `delete` を受信して applied にした端末が、同じ messageId でログの順で前の bob の `post` を受信する
- **THEN** message は作り直され、投稿者は bob で、mallory の `delete` は ignored で、bob の `post` は applied である

#### Scenario: replay の中で投げる

- **WHEN** consume で常に `RebuildRequiredError` を投げるテスト用のプラグインの operation を受信する
- **THEN** プラグインは 1 回だけ作り直され、その operation は broken になる

#### Scenario: ほかのプラグインの operation と一緒に届く

- **WHEN** tag の operation、message の作り直しを求める `post`、別の tag の operation の順に、1 回で受信する
- **THEN** 2 つの tag の operation は applied になって 1 件ずつ `applied` で通知され、message は 1 回だけ作り直され、`changed` は `tag` と `message` を載せて 1 回だけ出る
