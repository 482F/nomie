# message-body Specification

## Purpose

message の本文の描き方 (timeline の各件と 1 件の画面の閲覧): Markdown の書き方、HTML・リンク・画像の扱い、リンクの開き方。

## Requirements

### Requirement: 本文の描き方

message の本文は、CommonMark と GFM の表・打ち消し線の Markdown として描 SHALL く。1 つの改行も改行として描 SHALL く。
本文の中の HTML は要素にせず、文字のまま出 SHALL す。本文のどの部分も、スクリプトの実行・決めた表に無い要素・要素ごとに決めた表に無い属性 (イベントの属性など) にならな SHALL い (表の列のそろえは、th・td の style の text-align だけにする)。
記号の置き換え (引用符やダッシュ) はしな SHALL い。

#### Scenario: 書き方を描く

- **WHEN** 本文 `# 題` と `**太字** と *斜体*`、`- 項目`、`| a | b |` の表を描く
- **THEN** 見出し・太字・斜体・箇条書き・表として描かれる

#### Scenario: 1 つの改行

- **WHEN** 本文 `一行目` と `二行目` を 1 つの改行でつないで描く
- **THEN** 2 行に分かれて描かれる

#### Scenario: HTML とスクリプト

- **WHEN** 本文 `<script>...</script>` と `<img src=x onerror=...>` を描く
- **THEN** どちらも文字のまま描かれ、script と img の要素は作られず、スクリプトは走らない

### Requirement: リンク

URL として解釈でき、`http:`・`https:`・`mailto:` のリンクだけを、新しいタブで開き参照元を渡さないリンク (`target="_blank"`、`rel="noopener noreferrer"`) として描 SHALL く。
ほかの形 (相対の URL・`javascript:`・`data:` など) のリンクは、リンクにせず文字を出 SHALL す。
本文の中の `http://`・`https://`・`mailto:` で始まる語と、`<...>` で囲んだ URL は、自動でリンクに SHALL する。それ以外の形 (`www.` で始まる語、ただのメールアドレス、`setup.sh` のような語) は自動でリンクにしな SHALL い。
自動のリンクの文字は、書いたまま出 SHALL す (punycode や `%XX` を別の文字に直さない)。
リンクの href と title の 1 行目には、書いたままの文字ではなく、解釈したリンクの先の URL (host は punycode) を入れ SHALL る。
リンクの中にリンクは作らな SHALL い。

#### Scenario: 外のリンク

- **WHEN** 本文 `[名前](https://example.com/)` を描いて、そのリンクを押す
- **THEN** `https://example.com/` が新しいタブで開く

#### Scenario: 危ないリンク

- **WHEN** 本文 `[a](javascript:alert(1))` と `[b](/relative)` を描く
- **THEN** どちらもリンクにならない

#### Scenario: 自動のリンク

- **WHEN** 本文 `見て https://example.com/x と setup.sh と www.example.com` を描く
- **THEN** `https://example.com/x` だけがリンクになる

#### Scenario: 似た文字に直さない

- **WHEN** 本文 `https://xn--80ak6aa92e.com` を描く
- **THEN** リンクの文字は `https://xn--80ak6aa92e.com` のまま描かれる

#### Scenario: 書いた title

- **WHEN** 本文 `[x](https://evil.example/ "https://bank.example/")` を描く
- **THEN** リンクの title の 1 行目は `https://evil.example/` になる

### Requirement: リンクの開き方

web 版では、本文のリンクを押すと新しいタブで開 SHALL く。Tauri 版では、既定のブラウザで開く口を足すまで、本文のリンクを押しても何もしな SHALL い (nomie の画面を外のページに置き換えないため)。

#### Scenario: Tauri 版

- **WHEN** Tauri 版で本文のリンクを押す
- **THEN** nomie の画面はそのまま残り、どこも開かない

### Requirement: 画像

本文の画像は読み込まな SHALL い。画像の代わりの文字 (無ければ URL) に「画像: 」を前に付けて、画像の URL へのリンク (リンクの規則に従う) として描 SHALL く。

#### Scenario: 画像を読み込まない

- **WHEN** 本文 `![猫](https://example.com/cat.png)` を描く
- **THEN** img の要素は作られず、`https://example.com/cat.png` へのリンク「画像: 猫」が描かれる
