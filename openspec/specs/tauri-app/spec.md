# tauri-app Specification

## Purpose

client-web の画面と本体を、Tauri 2 のアプリとして Windows と Android で動かす。
アプリは client-web のビルドしたものをそのまま読み、本体と保存先は web-host の要件のとおり webview の中で動く。
この capability のシナリオは実機でしか確かめられず、`pnpm run check` には入らない (識別子と scheme の固定のテストを除く)。確かめる端末は、ユーザーの Android の端末と Windows の PC である。

## Requirements

### Requirement: client-web のビルドしたものを読む

client-tauri のアプリは、client-web のビルドしたもの (`client-web/dist`) を画面として読 SHALL む。client-tauri は画面と本体のコードを持たず、本体の置き場所と保存先は web-host の要件に従う。

#### Scenario: Android で一覧が出る

- **WHEN** release でビルドした APK を Android の端末に入れて、初めて起動する
- **THEN** 画面にワークスペースの一覧 (空) が出て、本体の用意の失敗は出ない

#### Scenario: Windows で一覧が出る

- **WHEN** Windows 向けにビルドしたアプリを Windows の PC に入れて、初めて起動する
- **THEN** 画面にワークスペースの一覧 (空) が出て、本体の用意の失敗は出ない

#### Scenario: 起動し直しても残る

- **WHEN** アプリでワークスペースを作って message を投稿し、アプリを終了してから起動し直す
- **THEN** 一覧にそのワークスペースがあり、開くと投稿した message が timeline にある

### Requirement: 識別子と scheme を固定する

client-tauri のアプリの識別子は決まった値で、画面の scheme は `http://tauri.localhost` (`useHttpsScheme` が false) で SHALL ある。
識別子と scheme は webview の保存場所を決めるので、変えると前のデータは新しいアプリから見えない。

#### Scenario: 設定が決まった値である

- **WHEN** test が `client-tauri/src-tauri/tauri.conf.json` と `gen/android/app/build.gradle.kts` を読む
- **THEN** `identifier`・`applicationId`・`namespace` は同じ決まった値で、ウィンドウの `useHttpsScheme` は false で、`androidTauriProtocolHostname`・ウィンドウの `dataDirectory`・`appDirectoriesOverride` は無い

### Requirement: Android のバックアップと機種変更の移行から外す

client-tauri の Android のアプリは、アプリのデータをクラウドのバックアップと端末間の移行のどちらにも入れな SHALL い。端末固有の保存先 (actorId と、その端末の operation の seq) を他の端末に複製しないため。

#### Scenario: バックアップの設定

- **WHEN** test が Android の manifest とデータの取り出しの規則のファイルを読む
- **THEN** `allowBackup` は false で、規則はクラウドのバックアップと端末間の移行の両方からすべてのデータを外す

### Requirement: 1 つのウィンドウ

client-tauri のアプリは、ウィンドウを 1 つだけ開 SHALL く。Windows で 2 回目に起動したときは新しいウィンドウを開かず、前のウィンドウを前に出す。

#### Scenario: 起動するとウィンドウが 1 つ開く

- **WHEN** Windows でアプリを起動する
- **THEN** ウィンドウが 1 つ開き、画面にワークスペースの一覧が出る

#### Scenario: 2 回目の起動

- **WHEN** Windows でアプリを起動したまま、もう一度起動する
- **THEN** ウィンドウは 1 つのままで、前のウィンドウが前に出て、使える状態のままである

### Requirement: Android では平文の通信を許す

client-tauri の Android のアプリは、release のビルドでも平文の通信 (`ws://`) を許 SHALL す。中継サーバが LAN の中で `ws://` で動くため。

#### Scenario: 平文の設定

- **WHEN** test が `gen/android/app/build.gradle.kts` を読む
- **THEN** `defaultConfig` の `usesCleartextTraffic` は true で、どの build type もそれを上書きしない

#### Scenario: LAN の中継サーバとつながる

- **WHEN** release でビルドした APK を入れた Android の端末で、同じ LAN の PC で動く中継サーバの `ws://<PC の IP>:<番号>` を指定してワークスペースを作る
- **THEN** ワークスペースが作られ、同じワークスペースを開いた PC の web 版と message が同期する
