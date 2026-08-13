# ============================================================================
# enable-ssh-windows.ps1
# สคริปต์เปิด OpenSSH Server บน Windows เพื่อให้ส่งไฟล์ + build AgentKID จาก Mac ได้
#
# วิธีใช้ (รันบนเครื่อง Windows เป้าหมาย — เช่น 192.168.1.112):
#   1. คลิกขวา PowerShell → "Run as Administrator"
#   2. รัน:
#        powershell -ExecutionPolicy Bypass -File enable-ssh-windows.ps1
#   3. รอจนเห็นข้อความ "Done" แล้วบอกเครื่อง Mac ให้ทดสอบ ssh
# ============================================================================

$ErrorActionPreference = "Stop"

# --- ตรวจสอบว่ารันเป็น Administrator ---
$isAdmin = ([Security.Principal.WindowsPrincipal] `
    [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    Write-Host "ERROR: ต้องรัน PowerShell ในฐานะ Administrator" -ForegroundColor Red
    Write-Host "  คลิกขวา PowerShell -> Run as Administrator แล้วรันใหม่" -ForegroundColor Yellow
    exit 1
}

Write-Host ""
Write-Host "=== เปิด OpenSSH Server บน Windows ===" -ForegroundColor Cyan
Write-Host ""

# --- 1. ติดตั้ง OpenSSH Server ---
Write-Host "[1/5] ตรวจ/ติดตั้ง OpenSSH Server..." -ForegroundColor Yellow
$ssh = Get-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
if ($ssh.State -eq "Installed") {
    Write-Host "  ติดตั้งแล้ว (Installed)" -ForegroundColor Green
} else {
    Write-Host "  กำลังติดตั้ง... (อาจใช้เวลา 1-2 นาที)" -ForegroundColor Yellow
    Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 | Out-Null
    Write-Host "  ติดตั้งเรียบร้อย" -ForegroundColor Green
}

# --- 2. เริ่มบริการ sshd ---
Write-Host "[2/5] เริ่มบริการ sshd..." -ForegroundColor Yellow
Start-Service sshd -ErrorAction SilentlyContinue
Set-Service -Name sshd -StartupType 'Automatic'
$svc = Get-Service sshd
Write-Host "  sshd status: $($svc.Status) (Startup: $($svc.StartType))" -ForegroundColor Green

# --- 3. เปิด firewall port 22 ---
Write-Host "[3/5] เปิด firewall สำหรับ port 22..." -ForegroundColor Yellow
$rule = Get-NetFirewallRule -Name sshd -ErrorAction SilentlyContinue
if ($rule) {
    Write-Host "  firewall rule 'sshd' มีอยู่แล้ว" -ForegroundColor Green
} else {
    New-NetFirewallRule -Name sshd -DisplayName 'OpenSSH Server (sshd)' `
        -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null
    Write-Host "  สร้าง firewall rule 'sshd' แล้ว" -ForegroundColor Green
}

# --- 4. ตั้งค่าให้ใช้ password auth (ค่าเริ่มต้นของ OpenSSH บน Windows) ---
Write-Host "[4/5] ตั้งค่า sshd_config (อนุญาต password auth)..." -ForegroundColor Yellow
$sshdConfig = "$env:ProgramData\ssh\sshd_config"
if (Test-Path $sshdConfig) {
    $cfg = Get-Content $sshdConfig
    $changed = $false
    if ($cfg -match '^\s*#?\s*PasswordAuthentication\s') {
        $cfg = $cfg -replace '^\s*#?\s*PasswordAuthentication\s.*', 'PasswordAuthentication yes'
        $changed = $true
    } else {
        $cfg += 'PasswordAuthentication yes'
        $changed = $true
    }
    if ($changed) {
        Set-Content -Path $sshdConfig -Value $cfg -Encoding ASCII
        Write-Host "  ตั้ง PasswordAuthentication yes" -ForegroundColor Green
    }
    # รีสตาร์ท sshd เพื่อโหลด config ใหม่
    Restart-Service sshd
    Write-Host "  รีสตาร์ท sshd เพื่อโหลด config" -ForegroundColor Green
} else {
    Write-Host "  ไม่พบ sshd_config (ใช้ค่าเริ่มต้น — password auth เปิดอยู่แล้ว)" -ForegroundColor Green
}

# --- 5. ตรวจสอบ user + รหัสผ่าน ---
Write-Host "[5/5] ตรวจ user 'woraw'..." -ForegroundColor Yellow
$user = Get-LocalUser -Name 'woraw' -ErrorAction SilentlyContinue
if ($user) {
    Write-Host "  user 'woraw' มีอยู่ (Enabled: $($user.Enabled))" -ForegroundColor Green
} else {
    Write-Host "  user 'woraw' ไม่พบ — ตรวจสอบชื่อ user ที่จะใช้" -ForegroundColor Yellow
}

# --- สรุป ---
Write-Host ""
Write-Host "=== เสร็จแล้ว! ===" -ForegroundColor Green
Write-Host ""
Write-Host "ตอนนี้เครื่องนี้เปิด SSH แล้ว ทดสอบจาก Mac ได้ที่:" -ForegroundColor White
Write-Host ""
Write-Host "  ssh woraw@$env:COMPUTERNAME" -ForegroundColor Cyan
Write-Host "  (รหัสผ่านคือรหัส Windows login ของ user woraw)" -ForegroundColor White
Write-Host ""
Write-Host "ถ้าต้องการตั้งรหัสผ่านใหม่ให้ user woraw รัน:" -ForegroundColor White
Write-Host "  net user woraw 222555" -ForegroundColor Cyan
Write-Host ""
