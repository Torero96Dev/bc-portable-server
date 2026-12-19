@echo off
title Update Bondage Club Client
cd /d "%~dp0"

if exist "Bondage-College\.git" goto :update

echo Cloning Bondage Club client via Git sparse-checkout...
git -c http.sslBackend=openssl clone --depth 1 --filter=blob:none --sparse https://gitgud.io/BondageProjects/Bondage-College.git Bondage-College
if errorlevel 1 goto :fail_clone
git -c http.sslBackend=openssl -C Bondage-College sparse-checkout set BondageClub
if errorlevel 1 goto :fail_sparse
echo.
echo ==============================================
echo  Client downloaded successfully!
echo ==============================================
goto :done

:update
echo Fetching latest updates from upstream...
git -c http.sslBackend=openssl -C Bondage-College pull --ff-only origin master
if errorlevel 1 goto :fail_update
echo.
echo ==============================================
echo  Client updated successfully to latest master!
echo ==============================================
goto :done

:fail_clone
echo.
echo [Error] Clone failed. Check internet connection and git availability.
goto :done

:fail_sparse
echo.
echo [Error] Sparse checkout failed.
goto :done

:fail_update
echo.
echo [Error] Update failed. Check internet connection or git status.

:done
pause
