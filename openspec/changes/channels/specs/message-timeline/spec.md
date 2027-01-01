# message-timeline

## ADDED Requirements

### Requirement: 検索からチャンネルを作る

timeline は、今のワークスペースでログインしている間、「この検索でチャンネルを作る」リンクを出 SHALL す。リンクは `chat/channelSettings?id=&q=<今の q>` に移る。

#### Scenario: 検索からチャンネルを作る

- **WHEN** ログインした `#a` の timeline で「この検索でチャンネルを作る」を押す
- **THEN** チャンネルを作る画面が、query `#a` とタグ `a` を初期値にして描かれる
