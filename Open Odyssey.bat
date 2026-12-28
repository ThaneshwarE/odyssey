@echo off
setlocal
title Odyssey - keep this window open
pushd "%~dp0" || exit /b 1
node -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major>22||(major===22&&minor>=19)?0:1)" 2>nul
if errorlevel 1 (
  echo Install Node.js 22.19 or newer, then open this file again.
  goto failed
)
set "runner=pnpm"
where pnpm >nul 2>&1
if errorlevel 1 set "runner=npx --yes pnpm@10.20.0"
if not exist "node_modules\.bin\tsx.cmd" (
  echo Installing the project dependencies...
  call %runner% install --frozen-lockfile
  if errorlevel 1 goto failed
)
if not exist ".env" goto setup
if not exist "apps\api\.dev.vars" goto setup
if not exist "node_modules\.odyssey-ready" goto setup
goto run
:setup
echo Preparing local databases and demo restaurants...
call %runner% run setup
if errorlevel 1 goto failed
type nul > "node_modules\.odyssey-ready"
:run
echo Keep this window open. When the API and web server are ready, visit http://127.0.0.1:5173
call %runner% dev
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Check the messages above. See README.md for setup and port requirements.
popd
pause
exit /b 1
