@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules call npm install
if not exist tools\ffmpeg\ffmpeg.exe call npm run setup
if not exist tools\asr\onnx\encoder_model.onnx call npm run setup
if not exist tools\speech\encoder.onnx call npm run setup
if not exist dist call npm run build
rem The browser opens a moment later, when the server is ready.
if not defined NO_OPEN start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & start http://localhost:4790"
node server/index.ts
pause
