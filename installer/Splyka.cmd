@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "%~dp0node.exe" (
  echo.
  echo  Сначала распакуйте архив: щёлкните по нему правой кнопкой и выберите «Извлечь все».
  echo  Спочатку розпакуйте архів. / Please extract the archive first.
  echo.
  pause
  exit /b
)
start "Splyka" /min "%~dp0node.exe" --use-system-ca app\server\launch.ts
