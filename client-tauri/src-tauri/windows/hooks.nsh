; NSIS のインストーラの hook (change tauri-data-folder の spec の「PC に位置を残さない」)。
; 関連付けの ProgID (tauri.conf.json の fileAssociations の name) に FTA_NoRecentDocs (0x00100000) を付け、
; エクスプローラーで目印をダブルクリックしても、最近使ったファイルとジャンプリストに残さない
!macro NSIS_HOOK_POSTINSTALL
  WriteRegDWORD SHCTX "Software\Classes\nomie.datafolder" "EditFlags" 0x00100000
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\Classes\nomie.datafolder" "EditFlags"
!macroend
