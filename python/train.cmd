@echo off
rem Double-click to train in its own window, or run: train.cmd --name my-run --mask
rem The same command continues a run that was stopped. Ctrl+C stops and saves.
cd /d "%~dp0"
title DQN training
set "ARGS=%*"
if "%~1"=="" set "ARGS=--name rv-1m --steps 1000000"
python train_sb3.py %ARGS% --resume
echo.
pause
