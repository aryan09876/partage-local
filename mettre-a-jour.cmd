@echo off
rem Double-cliquez sur ce fichier pour mettre a jour Partage local sous Windows.
rem Il demande l'autorisation administrateur, sauvegarde, installe la nouvelle version et redemarre le service.
setlocal
cd /d "%~dp0"

rem pas encore administrateur : on se relance avec la demande Windows (UAC)
fltmc >nul 2>&1
if not errorlevel 1 goto :admin
echo Autorisation administrateur demandee...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs -WorkingDirectory '%~dp0'"
if errorlevel 1 (
  echo.
  echo Mise a jour annulee : il faut accepter la demande administrateur.
  goto :fin_erreur
)
exit /b 0

:admin
title Mise a jour de Partage local
chcp 65001 >nul
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 20 ou plus recent est necessaire : https://nodejs.org
  goto :fin_erreur
)
where git >nul 2>&1
if errorlevel 1 (
  echo git est necessaire pour la mise a jour : https://git-scm.com/download/win
  goto :fin_erreur
)
node "%~dp0manage.js" update
set CODE=%errorlevel%
echo.
if not defined PARTAGE_NO_PAUSE pause
exit /b %CODE%

:fin_erreur
echo.
if not defined PARTAGE_NO_PAUSE pause
exit /b 1
