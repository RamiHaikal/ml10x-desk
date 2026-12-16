; Hooks for the electron-builder NSIS setup (package.json build.nsis.include).

!ifndef BUILD_UNINSTALLER
  ; scripts/patch-electron-builder.cjs unpacks the app with ml10xExtractProgress
  ; as the 7-Zip callback, between ml10xExtractStart and ml10xExtractEnd.
  ; 7-Zip sets the progress bar's position from 0 to the top of its range, and
  ; the install then sets it back to its own position. Before the unpack, the
  ; range is moved down so 7-Zip's 0 sits where the install had got to: the bar
  ; fills from there to the end. After it, the range ends at that same point,
  ; so the rest of the install shows full instead of dropping back. The line
  ; above the bar shows how far the unpack is, then the copy.
  !define ML10X_EXTRACT_CALLBACK
  Var ml10xBar
  Var ml10xBarAt
  Var ml10xExtractShown

  Function ml10xExtractStart
    FindWindow $ml10xBar "#32770" "" $HWNDPARENT
    GetDlgItem $ml10xBar $ml10xBar 1004
    SendMessage $ml10xBar 0x0408 0 0 $ml10xBarAt ; PBM_GETPOS
    SendMessage $ml10xBar 0x0407 0 0 $R7         ; PBM_GETRANGE, top
    ; low = -(at * top) / (top - at), so 0 shows at "at" and top shows full
    IntOp $R6 $R7 - $ml10xBarAt
    IntCmp $R6 0 0 0 +2
      StrCpy $R6 1
    IntOp $R5 $ml10xBarAt * $R7
    IntOp $R5 $R5 / $R6
    IntOp $R5 0 - $R5
    SendMessage $ml10xBar 0x0406 $R5 $R7         ; PBM_SETRANGE32
    StrCpy $ml10xExtractShown ""
  FunctionEnd

  Function ml10xExtractEnd
    SendMessage $ml10xBar 0x0406 0 $ml10xBarAt   ; PBM_SETRANGE32
  FunctionEnd

  Function ml10xExtractProgress
    Pop $R8 ; bytes done
    Pop $R9 ; bytes in all
    IntCmp $R9 0 done done
    IntOp $R7 $R9 / 100
    IntCmp $R7 0 0 0 +2
      StrCpy $R7 1
    IntOp $R7 $R8 / $R7
    IntCmp $R7 100 +2 +2
      StrCpy $R7 100
    StrCmp $R7 $ml10xExtractShown done
    StrCpy $ml10xExtractShown $R7
    SetDetailsPrint textonly
    IntCmp $R7 100 copying
      DetailPrint "Unpacking files: $R7%"
      Goto shown
    copying:
      DetailPrint "Copying files into the install folder..."
    shown:
    SetDetailsPrint none
    done:
  FunctionEnd
!endif

; Runs after the setup has copied files. A previous copy-install can leave
; Next's saved page in place, and that page is served ahead of the new one.
!macro customInstall
  RMDir /r "$INSTDIR\resources\standalone\.next\server\route-cache"
!macroend
