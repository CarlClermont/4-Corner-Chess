@echo off
title 4-Player 2v2 Corner Chess - Local Server
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to run the local server.
  echo Download Node.js from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
node server.js %*
pause
