@echo off
rem Double-click to set Flick up. It finds Node.js or helps to install it, then runs setup.mjs, which asks before it changes anything.
setlocal
cd /d "%~dp0"
title Flick
set "NODE=node"
where node >nul 2>nul && goto run
set "NODE=%ProgramFiles%\nodejs\node.exe"
if exist "%NODE%" goto run

echo Flick needs Node.js, a free program from https://nodejs.org. It is not on this PC yet.
echo.
where winget >nul 2>nul || goto byhand
choice /c YN /m "Install it now"
if errorlevel 2 goto byhand
winget install --exact --id OpenJS.NodeJS.LTS --source winget
if exist "%NODE%" goto run
echo.
echo Node.js was not installed.

:byhand
echo Download it from https://nodejs.org/en/download, install it, then double-click this file again.
choice /c YN /m "Open that page now"
if not errorlevel 2 start "" https://nodejs.org/en/download
goto end

:run
"%NODE%" setup.mjs %*

:end
echo.
pause
