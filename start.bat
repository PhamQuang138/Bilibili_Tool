@echo off
chcp 65001 >nul
title Bilibili & Douyin Video + Thumbnail Studio
cd /d "%~dp0"

if not exist "node_modules" (
  echo [1/2] Dang cai dat thu vien Node.js + FFmpeg lan dau...
  call npm install
)

echo [2/2] Dang khoi dong Bilibili ^& Douyin Tool tai http://localhost:3688 ...
start "" "http://localhost:3688"
node src/server.js
pause
