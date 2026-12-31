@echo off
chcp 936 >nul
setlocal

set "VER=V1.0.0"
set "CXX=g++"
if exist "C:\MinGW\bin\g++.exe" set "CXX=C:\MinGW\bin\g++.exe"
if not exist "%CXX%" (
  where g++ >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] 未找到 g++，请安装 MinGW-w64 或把 g++.exe 加入 PATH
    exit /b 1
  )
)

if not exist build mkdir build
if not exist build\data mkdir build\data
if not exist build\data\changelog.json copy /Y data\changelog.json build\data\changelog.json >nul
copy /Y data\game_catalog.json build\data\game_catalog.json >nul

set "WINDRES=windres"
if exist "C:\MinGW\bin\windres.exe" set "WINDRES=C:\MinGW\bin\windres.exe"

echo [0/5] 编译航天封面图标与启动页资源 ...
"%WINDRES%" -I src\ui src\ui\app.rc -O coff -o build\app_res.o
if errorlevel 1 goto failed

echo [1/5] 编译桌面端 TechMeowBoardGame.exe （不含游戏规则与 AI）...
"%CXX%" -std=c++14 -O2 -mwindows -o build\TechMeowBoardGame.exe ^
  src\main_gui.cpp src\room_manager.cpp src\games\selftest_game.cpp ^
  src\ui\win32_app.cpp src\http\http_client.cpp src\voice\voice_client.cpp ^
  src\net\auto_setup.cpp build\app_res.o -lws2_32 -lshell32 -lwinmm -lgdiplus -lole32
if errorlevel 1 goto failed

echo [2/5] 编译服务端 BoardGameServer.exe （含全部规则与 AI）...
"%CXX%" -std=c++14 -O2 -o build\BoardGameServer.exe ^
  src\main_server.cpp src\room_manager.cpp src\games\selftest_game.cpp ^
  src\ai\selftest_ai.cpp src\http\http_server.cpp src\voice\voice_relay.cpp ^
  src\http\http_client.cpp src\net\auto_setup.cpp build\app_res.o -lws2_32 -pthread
if errorlevel 1 goto failed

echo [3/5] 编译发版自检 release_check.exe ...
"%CXX%" -std=c++14 -O2 -o build\release_check.exe tools\release_check.cpp
if errorlevel 1 goto failed

if defined WEBVIEW2_SDK_DIR if exist "%WEBVIEW2_SDK_DIR%\WebView2.h" (
  echo [4/5] 编译 Windows WebView2 下载版（直连线上后端）...
  "%CXX%" -std=c++14 -O2 -mwindows -I"%WEBVIEW2_SDK_DIR%" -I src -o build\TechMeowLauncher.exe ^
    src\main_webview.cpp build\app_res.o -Lbuild -lWebView2Loader -lole32 -lshell32 -lshlwapi -luuid
  if errorlevel 1 goto failed
  copy /Y "%WEBVIEW2_SDK_DIR%\..\WebView2Loader.dll" build\WebView2Loader.dll >nul
  if not exist build\release\stage_webview mkdir build\release\stage_webview
  copy /Y build\TechMeowLauncher.exe build\release\stage_webview\科技喵桌游.exe >nul
  copy /Y build\WebView2Loader.dll build\release\stage_webview\WebView2Loader.dll >nul
  powershell -NoProfile -Command "Compress-Archive -Force -Path 'build\release\stage_webview\*' -DestinationPath 'build\release\TechMeowBoardGame-%VER%-win64.zip'" >nul
  if errorlevel 1 goto failed
)

echo [6/5] 打包更新包 build\release\TechMeowBoardGame-%VER%.zip ...
if not exist build\release\stage\data mkdir build\release\stage\data
copy /Y build\TechMeowBoardGame.exe build\release\stage\TechMeowBoardGame.exe >nul
copy /Y build\data\changelog.json build\release\stage\data\changelog.json >nul
copy /Y build\data\game_catalog.json build\release\stage\data\game_catalog.json >nul
powershell -NoProfile -Command "Compress-Archive -Force -Path 'build\release\stage\*' -DestinationPath 'build\release\TechMeowBoardGame-%VER%.zip'" >nul
if errorlevel 1 goto failed

echo.
echo [OK] 构建完成
echo   桌面端：build\TechMeowBoardGame.exe
echo   服务端：build\BoardGameServer.exe --server --port 3000
echo   自检：  build\BoardGameServer.exe --selftest ^| build\release_check.exe .
echo   更新包：build\release\TechMeowBoardGame-%VER%.zip
exit /b 0

:failed
echo [ERROR] 构建失败
exit /b 1
