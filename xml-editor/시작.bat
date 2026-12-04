@echo off
setlocal
cd /d "%~dp0"
set "XML_EDITOR_NODE=%~dp0runtime\node.exe"
if exist "%XML_EDITOR_NODE%" goto run
where node >nul 2>&1
if errorlevel 1 (
  echo The bundled runtime is missing: runtime\node.exe
  echo Extract the entire offline ZIP, then run this file again.
  pause
  exit /b 1
)
set "XML_EDITOR_NODE=node"
:run
"%XML_EDITOR_NODE%" "%~dp0server.js" %*
set "XML_EDITOR_EXIT=%errorlevel%"
if not "%XML_EDITOR_EXIT%"=="0" pause
exit /b %XML_EDITOR_EXIT%
endlocal
