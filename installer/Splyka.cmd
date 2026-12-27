@echo off
cd /d "%~dp0"
start "Splyka" /min "%~dp0node.exe" --use-system-ca app\server\launch.ts
