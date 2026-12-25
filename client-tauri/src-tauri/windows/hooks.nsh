; NSIS のインストーラの hook (change tauri-data-folder の spec の「PC に位置を残さない」)。
; 関連付けの ProgID (tauri.conf.json の fileAssociations の name) に FTA_NoRecentDocs (0x00100000) を付け、
; エクスプローラーで目印をダブルクリックしても、最近使ったファイルとジャンプリストに残さない
!macro NSIS_HOOK_POSTINSTALL
  WriteRegDWORD SHCTX "Software\Classes\nomie.datafolder" "EditFlags" 0x00100000
!macroend

; Tauri のアンインストーラは ProgID を消すが、拡張子のキー (.nomie) は空の既定値とバックアップの値を残したままにする
; (2026-12-25 に Windows で確かめた)。ほかのアプリに割り当てられていなければ、キーごと消す
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\Classes\nomie.datafolder" "EditFlags"
  ReadRegStr $0 SHCTX "Software\Classes\.nomie" ""
  ${If} $0 == ""
  ${OrIf} $0 == "nomie.datafolder"
    DeleteRegKey SHCTX "Software\Classes\.nomie"
  ${EndIf}
!macroend
