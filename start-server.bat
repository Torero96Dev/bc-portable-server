@echo off
title Bondage Club Portable Server
cd /d "%~dp0"
"%~dp0server.exe" %* <nul
if %ERRORLEVEL% NEQ 0 (
    if %ERRORLEVEL% NEQ 130 (
        echo.
        echo [Server exited with error code %ERRORLEVEL%]
        pause
    )
)

