@echo off
chcp 65001 >nul
title travel-note
cd /d "%~dp0"
echo.
echo   travel-note - 一键启动
echo.
call npm start
echo.
pause
