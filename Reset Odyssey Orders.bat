@echo off
setlocal
title Reset Odyssey demo orders
echo Keep Odyssey running. Finish any actions in the dashboard first.
echo This removes later history and cancels pending AI actions on the selected
echo sample order. Other orders and restaurant settings stay as they are.
echo.
echo   1  Mario's Pizza   M-1002 back to Accepted
echo   2  Sakura Sushi    S-2003 back to Pending
echo   3  Both sample orders
echo   Q  Quit without changes
echo.
choice /C 123Q /N /M "Choose 1, 2, 3 or Q: "
set "selection=%errorlevel%"
if %selection% GEQ 4 exit /b
if %selection% LSS 1 exit /b
choice /C YN /N /M "Reset the selected demo order history now? [Y/N] "
if not "%errorlevel%"=="1" exit /b
pushd "%~dp0" || exit /b 1
if not exist "node_modules\.bin\tsx.cmd" (
  echo Start Open Odyssey.bat first.
  popd
  pause
  exit /b 1
)
node --import tsx packages/db/scripts/reset-orders.ts "%selection%"
set "result=%errorlevel%"
popd
pause
exit /b %result%
