; 拾知安装器定制脚本（electron-builder NSIS 模板钩子）。
; 侧边图由 electron-builder 自动拾取 build/installerSidebar.bmp 与
; build/uninstallerSidebar.bmp。
;
; 页面布局：
;   安装：欢迎 → 选择位置 → 安装选项（本文件）→ 进度 → 完成
;   卸载：确认（本文件，替换默认欢迎页）→ 进度 → 完成

!include "nsDialogs.nsh"

; ---------------- 文案与变量 ----------------
; customHeader 由模板在语言文件加载之后展开，LangString 只能在这里声明。
!macro customHeader
  LangString shizhiOptionsTitle ${LANG_SIMPCHINESE} "安装选项"
  LangString shizhiOptionsTitle ${LANG_ENGLISH} "Installation options"
  LangString shizhiOptionsSubtitle ${LANG_SIMPCHINESE} "选择要创建的内容，之后可在应用设置中修改。"
  LangString shizhiOptionsSubtitle ${LANG_ENGLISH} "Choose what to create. You can change these later in the app settings."
  LangString shizhiOptDesktop ${LANG_SIMPCHINESE} "创建桌面快捷方式"
  LangString shizhiOptDesktop ${LANG_ENGLISH} "Create a desktop shortcut"
  LangString shizhiOptAutostart ${LANG_SIMPCHINESE} "开机自动启动（托盘常驻）"
  LangString shizhiOptAutostart ${LANG_ENGLISH} "Start with Windows (runs in the tray)"

  LangString shizhiUnTitle ${LANG_SIMPCHINESE} "卸载 拾知"
  LangString shizhiUnTitle ${LANG_ENGLISH} "Uninstall 拾知"
  LangString shizhiUnSubtitle ${LANG_SIMPCHINESE} "我会变得更好回来的。"
  LangString shizhiUnSubtitle ${LANG_ENGLISH} "I'll come back better."
  LangString shizhiUnKeepData ${LANG_SIMPCHINESE} "保留用户数据"
  LangString shizhiUnKeepData ${LANG_ENGLISH} "Keep my data"
  LangString shizhiUnKeepDataHint ${LANG_SIMPCHINESE} "文档、日志、附件、设置与备份会保留在 AppData\shizhi，下次回来无缝续写。取消勾选将永久删除这些数据。"
  LangString shizhiUnKeepDataHint ${LANG_ENGLISH} "Documents, journals, attachments, settings and backups stay in AppData\shizhi for your next install. Unchecking deletes them permanently."
!macroend

Var shizhiDialog
Var shizhiChkDesktop
Var shizhiChkAutostart
Var shizhiDesktopState
Var shizhiAutostartState
Var shizhiChkKeepData
Var shizhiKeepDataState

; ---------------- 默认值（静默安装 / 静默卸载不会执行页面） ----------------
!macro customInit
  StrCpy $shizhiDesktopState ${BST_CHECKED}
  StrCpy $shizhiAutostartState ${BST_UNCHECKED}
!macroend

!macro customUnInit
  StrCpy $shizhiKeepDataState ${BST_CHECKED}
!macroend

; ---------------- 安装选项页（目录页之后、安装之前） ----------------
!macro customPageAfterChangeDir
  Page custom shizhiOptionsPageCreate shizhiOptionsPageLeave
!macroend

Function shizhiOptionsPageCreate
  ; 应用内更新走静默安装，跳过本页。
  ${If} ${isUpdated}
    Abort
  ${EndIf}

  !insertmacro MUI_HEADER_TEXT "$(shizhiOptionsTitle)" "$(shizhiOptionsSubtitle)"

  nsDialogs::Create 1018
  Pop $shizhiDialog
  ${If} $shizhiDialog == error
    Abort
  ${EndIf}

  ${NSD_CreateCheckbox} 0 10u 100% 12u "$(shizhiOptDesktop)"
  Pop $shizhiChkDesktop
  ${NSD_SetState} $shizhiChkDesktop ${BST_CHECKED}

  ${NSD_CreateCheckbox} 0 30u 100% 12u "$(shizhiOptAutostart)"
  Pop $shizhiChkAutostart

  nsDialogs::Show
FunctionEnd

Function shizhiOptionsPageLeave
  ${NSD_GetState} $shizhiChkDesktop $shizhiDesktopState
  ${NSD_GetState} $shizhiChkAutostart $shizhiAutostartState
FunctionEnd

; ---------------- 安装完成后应用选项 ----------------
!macro customInstall
  ; 模板已按配置创建桌面快捷方式；用户取消勾选时删掉它。
  ${If} $shizhiDesktopState != ${BST_CHECKED}
    Delete "$DESKTOP\拾知.lnk"
  ${EndIf}

  ${If} $shizhiAutostartState == ${BST_CHECKED}
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "拾知" '"$INSTDIR\拾知.exe"'
  ${Else}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "拾知"
  ${EndIf}
!macroend

; ---------------- 卸载确认页（替换默认欢迎页） ----------------
!macro customUnWelcomePage
  UninstPage custom un.shizhiUnPageCreate un.shizhiUnPageLeave
!macroend

Function un.shizhiUnPageCreate
  !insertmacro MUI_HEADER_TEXT "$(shizhiUnTitle)" "$(shizhiUnSubtitle)"

  nsDialogs::Create 1018
  Pop $shizhiDialog
  ${If} $shizhiDialog == error
    Abort
  ${EndIf}

  ${NSD_CreateCheckbox} 0 10u 100% 12u "$(shizhiUnKeepData)"
  Pop $shizhiChkKeepData
  ${NSD_SetState} $shizhiChkKeepData ${BST_CHECKED}

  ${NSD_CreateLabel} 14u 32u 100% 56u "$(shizhiUnKeepDataHint)"
  Pop $0

  nsDialogs::Show
FunctionEnd

Function un.shizhiUnPageLeave
  ${NSD_GetState} $shizhiChkKeepData $shizhiKeepDataState
FunctionEnd

; ---------------- 卸载时执行（删文件之前） ----------------
!macro customUnInstall
  ; 自启注册项指向安装目录，卸载后必须移除（无论是否保留数据）。
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "拾知"

  ; 页面未执行（静默卸载）时默认保留数据。
  ${If} $shizhiKeepDataState != ${BST_CHECKED}
    RMDir /r "$APPDATA\shizhi"
  ${EndIf}
!macroend
