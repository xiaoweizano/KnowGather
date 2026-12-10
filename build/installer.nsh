!macro customUnInstall
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Do you also want to permanently delete Shizhi's local data (documents, attachments, settings and backups)? Choose No to keep your data for a future reinstall." IDNO skipShizhiDataRemoval
  RMDir /r "$APPDATA\shizhi"
  skipShizhiDataRemoval:
!macroend
