@echo off
REM ============================================================================
REM run-enable-ssh.bat
REM Double-click ไฟล์นี้บนเครื่อง Windows 112 เพื่อเปิด SSH อัตโนมัติ
REM (จะขอสิทธิ์ Administrator เอง แล้วเรียก enable-ssh-windows.ps1)
REM ============================================================================

cd /d "%~dp0"

REM ตรวจสอบสิทธิ์ Administrator — ถ้ายังไม่ใช่ จะยกระดับเอง
net session >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo กำลังขอสิทธิ์ Administrator...
    powershell -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

REM รันสคริปต์ PowerShell
powershell -ExecutionPolicy Bypass -NoProfile -File "%~dp0enable-ssh-windows.ps1"

echo.
echo กดปุ่มใดๆ เพื่อปิด...
pause >nul
