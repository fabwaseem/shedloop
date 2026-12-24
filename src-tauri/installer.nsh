; SPDX-License-Identifier: AGPL-3.0-only
; Copyright (C) 2026 Waseem Anjum
; ONNX Runtime needs Microsoft's Visual C++ runtime, which a fresh Windows lacks.
!include "LogicLib.nsh"
!include "x64.nsh"
!macro NSIS_HOOK_POSTINSTALL
  ${DisableX64FSRedirection}
  ${IfNot} ${FileExists} "$SYSDIR\msvcp140_1.dll"
    MessageBox MB_YESNO|MB_ICONINFORMATION "Shedloop needs the Microsoft Visual C++ runtime, which this PC does not have.$\n$\nDownload it from Microsoft now? Install it, then start Shedloop." /SD IDNO IDNO +2
    ExecShell "open" "https://aka.ms/vs/17/release/vc_redist.x64.exe"
  ${EndIf}
  ${EnableX64FSRedirection}
!macroend
