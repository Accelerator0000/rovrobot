@echo off
cd /d "%~dp0server"
echo ====================================
echo   水下机器人 - 启动中...
echo ====================================
echo.
echo 打开览厉器: http://localhost:8080
echo.
echo 正在启动服务器...
echo.
node index.js
if errorlevel 1 (
    echo.
    echo 请先安装 Node.js
    echo 下载: https://nodejs.org
)
pause
