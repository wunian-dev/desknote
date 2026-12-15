@echo off
chcp 936 >nul
setlocal

rem ============================================
rem  备忘画板 - 开发模式启动脚本 (Tauri 2 + Vite)
rem  双击运行，启动 Tauri 开发窗口
rem ============================================

set "PATH=%USERPROFILE%\.cargo\bin;%USERPROFILE%\.workbuddy\binaries\node\versions\22.23.4-6;%PATH%"

rustc --version >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 rustc，请先安装 Rust: https://rustup.rs
    pause
    exit /b 1
)

cargo --version >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 cargo，请先安装 Rust: https://rustup.rs
    pause
    exit /b 1
)

node --version >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 Node.js，请先安装 Node.js 22+
    pause
    exit /b 1
)

cd /d "%~dp0"

if not exist "node_modules" (
    echo [信息] 正在安装前端依赖，请稍候...
    call npm install
    if errorlevel 1 (
        echo [错误] npm install 失败
        pause
        exit /b 1
    )
)

echo [信息] 启动 Tauri 开发模式...
echo.
call npm run tauri dev

pause
