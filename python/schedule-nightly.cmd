@echo off
rem Run once: starts auto-train.cmd every night at 01:00 while you are signed in to Windows and the computer is on.
rem Undo: schedule-nightly.cmd remove
if /i "%~1"=="remove" (schtasks /Delete /TN "DQN league" /F) else (schtasks /Create /TN "DQN league" /TR "\"%~dp0auto-train.cmd\"" /SC DAILY /ST 01:00 /F)
pause
