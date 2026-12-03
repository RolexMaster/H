@echo off
setlocal
where cl.exe >nul 2>nul
if errorlevel 1 if exist "%~dp0..\..\.build-tools\env-v141-x64.bat" call "%~dp0..\..\.build-tools\env-v141-x64.bat"
where cl.exe >nul 2>nul
if errorlevel 1 (
    echo C++ compiler not found. Use a Build Tools developer command prompt with MSVC v141 and Windows SDK.
    exit /b 1
)
pushd "%~dp0"
if errorlevel 1 exit /b 1
if not exist "bin" mkdir "bin"
if not exist "bin" goto failed
set "flags=/nologo /EHsc /std:c++14 /utf-8 /W4 /O2 /MD /DUNICODE /D_UNICODE"
cl.exe %flags% /c "SoftkeyNavigator.cpp" /Fo"bin\SoftkeyNavigator.obj"
if errorlevel 1 goto failed
cl.exe %flags% "NavigatorTests.cpp" "bin\SoftkeyNavigator.obj" /Fo"bin\NavigatorTests.obj" /Fe"bin\navigator_tests.exe"
if errorlevel 1 goto failed
"bin\navigator_tests.exe"
if errorlevel 1 goto failed
cl.exe %flags% /c "MsxmlLoader.cpp" /Fo"bin\MsxmlLoader.obj"
if errorlevel 1 goto failed
cl.exe %flags% /c "Win32SoftkeyPanel.cpp" /Fo"bin\Win32SoftkeyPanel.obj"
if errorlevel 1 goto failed
cl.exe %flags% /c "SoftkeyMenu.cpp" /Fo"bin\SoftkeyMenu.obj"
if errorlevel 1 goto failed
cl.exe %flags% /c "SoftkeyMenuWin32.cpp" /Fo"bin\SoftkeyMenuWin32.obj"
if errorlevel 1 goto failed
lib.exe /nologo /OUT:"bin\SoftkeyPanel.lib" "bin\SoftkeyNavigator.obj" "bin\MsxmlLoader.obj" "bin\Win32SoftkeyPanel.obj" "bin\SoftkeyMenu.obj" "bin\SoftkeyMenuWin32.obj"
if errorlevel 1 goto failed
cl.exe %flags% "SoftkeyMenuTests.cpp" "bin\SoftkeyPanel.lib" /Fo"bin\SoftkeyMenuTests.obj" /Fe"bin\softkey_menu_tests.exe"
if errorlevel 1 goto failed
"bin\softkey_menu_tests.exe"
if errorlevel 1 goto failed
cl.exe %flags% "SoftkeyMenuExample.cpp" "bin\SoftkeyPanel.lib" /Fo"bin\SoftkeyMenuExample.obj" /Fe"bin\softkey_menu_example.exe"
if errorlevel 1 goto failed
echo Built: %~dp0bin\SoftkeyPanel.lib
echo Example: cd /d "%~dp0" ^& bin\softkey_menu_example.exe
popd
exit /b 0
:failed
popd
exit /b 1
