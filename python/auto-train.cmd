@echo off
rem Trains by itself for 7 hours and pushes the results to the branch auto/league. Close with Ctrl+C at any time.
cd /d "%~dp0"
title DQN league
python auto_train.py --hours 7 --publish %*
if "%~1"=="" timeout /t 30
