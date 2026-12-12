; 拾知安装器定制脚本（electron-builder NSIS 模板钩子）。
; 侧边图由 electron-builder 自动拾取 build/installerSidebar.bmp（安装全程）与
; build/uninstallerSidebar.bmp（仅卸载 FINISH 页，自定义确认页无侧栏位）。
;
; 页面布局：
;   安装：欢迎 → 选择位置 → 安装选项（本文件）→ 进度 → 完成
;   卸载：确认（本文件，替换默认欢迎页）→ 进度 → 完成

!include "nsDialogs.nsh"

; ---------------- 文案、变量与页面函数 ----------------
; 用户 include 在模板的 MUI2.nsh 之前展开（installer.nsi:9 之后 :46 才展开
; customHeader），所以 LangString、Var 与使用 MUI_HEADER_TEXT / nsDialogs 的
; 页面函数必须全部定义在本宏内；Page / UninstPage 命令对函数是后向引用，
; 函数定义晚于 Page 命令没有问题。
;
; customHeader 在安装与 BUILD_UNINSTALLER 两个 pass 都会展开，而
; electron-builder 以 -WX（警告即错误）编译：安装侧函数出现在卸载 pass 会报
; 6010（未引用函数），un. 函数出现在安装 pass 会报 6020，专用变量还会报
; 6040。因此安装侧/卸载侧代码分别用条件编译隔离；共用变量与 LangString
; 留在外层。
!macro customHeader
  ; 注意：向 package.json 的 installerLanguages 添加语言时，必须为每条
  ; LangString 同步补对应语言的翻译，否则 makensis 编译失败。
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

  ; 两个 pass 共用的对话框句柄（单侧守卫会导致另一个 pass 报 6040）。
  Var shizhiDialog

  ; ---------------- 安装侧（仅安装 pass） ----------------
  !ifndef BUILD_UNINSTALLER
  Var shizhiChkDesktop
  Var shizhiChkAutostart
  Var shizhiDesktopState
  Var shizhiAutostartState
  Var shizhiOptionsPageShown
  Var shizhiAutostartExisting

  ; ---------------- 安装选项页（目录页之后、安装之前） ----------------
  Function shizhiOptionsPageCreate
    ; 应用内更新会以交互方式启动安装器（src/main/ipc.ts updateLaunch →
    ; shell.openPath），通常也会显示本页；只有带 --updated 参数时才跳过。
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

    ; 升级安装：勾选框按用户现状显示，避免把已有自启项当成新选择。
    ${NSD_CreateCheckbox} 0 30u 100% 12u "$(shizhiOptAutostart)"
    Pop $shizhiChkAutostart
    ${If} $shizhiAutostartExisting != ""
      ${NSD_SetState} $shizhiChkAutostart ${BST_CHECKED}
    ${Else}
      ${NSD_SetState} $shizhiChkAutostart ${BST_UNCHECKED}
    ${EndIf}

    nsDialogs::Show
  FunctionEnd

  Function shizhiOptionsPageLeave
    ${NSD_GetState} $shizhiChkDesktop $shizhiDesktopState
    ${NSD_GetState} $shizhiChkAutostart $shizhiAutostartState
    StrCpy $shizhiOptionsPageShown "1"
  FunctionEnd
  !endif

  ; ---------------- 卸载确认页（仅卸载 pass，替换默认欢迎页） ----------------
  !ifdef BUILD_UNINSTALLER
  Var shizhiChkKeepData
  Var shizhiKeepDataState
  Var shizhiUnHint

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
    Pop $shizhiUnHint

    nsDialogs::Show
  FunctionEnd

  Function un.shizhiUnPageLeave
    ${NSD_GetState} $shizhiChkKeepData $shizhiKeepDataState
  FunctionEnd
  !endif
!macroend

; ---------------- 默认值（静默安装 / 静默卸载不会执行页面） ----------------
!macro customInit
  ; 升级安装时读取已有自启项，选项页按现状预勾选。
  ReadRegStr $shizhiAutostartExisting HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "拾知"
  ; 旧版本用 Electron 默认 AUMID / 旧 app 名写入，回退读取以便正确预勾选。
  ${If} $shizhiAutostartExisting == ""
    ReadRegStr $shizhiAutostartExisting HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.knowgather.shizhi"
  ${EndIf}
  ${If} $shizhiAutostartExisting == ""
    ReadRegStr $shizhiAutostartExisting HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.拾知"
  ${EndIf}
  ${If} $shizhiAutostartExisting == ""
    ReadRegStr $shizhiAutostartExisting HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.shizhi"
  ${EndIf}
  ; 清残留标记：页面没跑过（静默安装 / 带 --updated 的更新安装）时，
  ; customInstall 靠 $shizhiOptionsPageShown 整体跳过注册表与快捷方式操作，
  ; 绝不误删用户已有的自启项。
  StrCpy $shizhiOptionsPageShown ""
!macroend

!macro customUnInit
  StrCpy $shizhiKeepDataState ${BST_CHECKED}
!macroend

; ---------------- 安装选项页（目录页之后、安装之前） ----------------
!macro customPageAfterChangeDir
  Page custom shizhiOptionsPageCreate shizhiOptionsPageLeave
!macroend

; ---------------- 安装完成后应用选项 ----------------
!macro customInstall
  ; 页面没跑过（静默安装 / 带 --updated 的更新安装）就完全不碰快捷方式、
  ; 注册表与标记文件。
  ${If} $shizhiOptionsPageShown == "1"
    ; 模板已按配置创建桌面快捷方式；用户取消勾选时删掉它。
    ${If} $shizhiDesktopState != ${BST_CHECKED}
      Delete "$newDesktopLink"
    ${EndIf}

    ${If} $shizhiAutostartState == ${BST_CHECKED}
      WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "拾知" '"$INSTDIR\拾知.exe"'
    ${Else}
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "拾知"
    ${EndIf}

    ; 采纳标记：页面执行过就总是写，内容按勾选状态为 on/off。
    ; 应用首启读到它就把 autoLaunch 设置同步为勾选状态——只写 Run 键不够，
    ; 否则取消勾选后旧设置（true）会在下次启动把自启项写回来。
    ; electron 的 userData 固定在 per-user %APPDATA%（src/main/index.ts setPath），
    ; "为所有用户安装"时 $APPDATA 解析为 ProgramData，需临时切回 current。
    SetShellVarContext current
    CreateDirectory "$APPDATA\shizhi"
    FileOpen $0 "$APPDATA\shizhi\shizhi-autostart-requested" w
    ${If} $0 != ""
      ${If} $shizhiAutostartState == ${BST_CHECKED}
        FileWrite $0 "on"
      ${Else}
        FileWrite $0 "off"
      ${EndIf}
      FileClose $0
    ${EndIf}
    ${If} $installMode == "all"
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend

; ---------------- 卸载确认页（替换默认欢迎页） ----------------
!macro customUnWelcomePage
  UninstPage custom un.shizhiUnPageCreate un.shizhiUnPageLeave
!macroend

; ---------------- 卸载时执行（删文件之前） ----------------
!macro customUnInstall
  ; 自启注册项指向安装目录，卸载后必须移除（无论是否保留数据）。
  ; electron 的数据永远在 per-user %APPDATA%，"为所有用户安装"时
  ; $APPDATA 解析为 ProgramData，需临时切回 current（与模板卸载侧一致）。
  ${If} $installMode == "all"
    SetShellVarContext current
  ${EndIf}
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "拾知"
  ; 旧版本由 Electron 默认 AUMID / 旧 app 名写入的悬挂项
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.knowgather.shizhi"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.拾知"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.shizhi"
  ; 自启标记记录上次安装页的选择；保留数据时也删，避免下次未勾选重装
  ; 误采纳旧标记。
  Delete "$APPDATA\shizhi\shizhi-autostart-requested"

  ; 页面未执行（静默卸载）时默认保留数据。
  ${If} $shizhiKeepDataState != ${BST_CHECKED}
    RMDir /r "$APPDATA\shizhi"
  ${EndIf}
  ${If} $installMode == "all"
    SetShellVarContext all
  ${EndIf}
!macroend
