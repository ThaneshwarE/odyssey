@echo off
setlocal
title Odyssey - add practice orders
pushd "%~dp0" || exit /b 1
if not exist "node_modules\.bin\tsx.cmd" (
  echo Start Open Odyssey.bat first.
  popd
  pause
  exit /b 1
)
echo Adding six practice orders to each local demo restaurant...
node --import tsx packages/db/scripts/practice-orders.ts
set "result=%errorlevel%"
popd
pause
exit /b %result%
