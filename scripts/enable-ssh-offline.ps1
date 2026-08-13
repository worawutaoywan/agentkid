# ============================================================================
# enable-ssh-offline.ps1
# สคริปต์เปิด OpenSSH Server บน Windows — ไม่ต้องใช้ Windows Update/Internet
#
# ใช้เมื่อ: enable-ssh-windows.ps1 ล้มเหลวเพราะ Add-WindowsCapability ไม่ได้
# วิธี: ตรวจหา sshd.exe ที่มีอยู่แล้วในเครื่อง หรือดาวน์โหลด portable
#
# วิธีใช้ (รันบนเครื่อง Windows เป้าหมาย):
#   1. คลิกขวา PowerShell -> Run as Administrator
#   2. รัน:
#        powershell -ExecutionPolicy Bypass -File enable-ssh-offline.ps1
# ============================================================================

$ErrorActionPreference = "Stop"

# --- ตรวจสอบว่ารันเป็น Administrator ---
$isAdmin = ([Security.Principal.WindowsPrincipal] `
    [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "ERROR: ต้องรัน PowerShell ในฐานะ Administrator" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "=== เปิด OpenSSH Server (offline mode) ===" -ForegroundColor Cyan
Write-Host ""

# --- ตรวจหา sshd.exe ที่มีอยู่แล้วในเครื่อง ---
$builtinSshd = "$env:WINDIR\System32\OpenSSH\sshd.exe"
$capSshd     = "$env:ProgramFiles\OpenSSH\sshd.exe"

if (Test-Path $builtinSshd) {
    $sshDir = Split-Path $builtinSshd
    Write-Host "[1/6] พบ OpenSSH ในตัว: $sshDir" -ForegroundColor Green
} elseif (Test-Path $capSshd) {
    $sshDir = Split-Path $capSshd
    Write-Host "[1/6] พบ OpenSSH ที่ติดตั้ง: $sshDir" -ForegroundColor Green
} else {
    Write-Host "[1/6] ไม่พบ sshd.exe ในเครื่อง — ลองติดตั้งผ่าน Windows Capability..." -ForegroundColor Yellow
    # ลอง Add-WindowsCapability (ถ้ามี internet ก็จะได้)
    try {
        Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 -ErrorAction Stop | Out-Null
        $sshDir = "$env:WINDIR\System32\OpenSSH"
        Write-Host "  ติดตั้งผ่าน Windows Capability ได้" -ForegroundColor Green
    } catch {
        Write-Host "  Add-WindowsCapability ล้มเหลว (อาจไม่มี internet)" -ForegroundColor Red
        Write-Host "  วิธีแก้: ดาวน์โหลด OpenSSH portable จากเครื่องอื่น" -ForegroundColor Yellow
        Write-Host "  ดูวิธีใน README-enable-ssh.md หัวข้อ 'ทางเลือก ค (offline)'" -ForegroundColor Yellow
        exit 1
    }
}

# --- ตรวจ host keys ถ้ายังไม่มีให้สร้าง ---
Write-Host "[2/6] ตรวจ/สร้าง host keys..." -ForegroundColor Yellow
$keys = & "$sshDir\ssh-keygen.exe" -A 2>&1
Write-Host "  host keys พร้อมแล้ว" -ForegroundColor Green

# --- ตั้งค่า sshd_config (ถ้ายังไม่มี ใช้ค่าเริ่มต้น) ---
Write-Host "[3/6] ตั้งค่า sshd_config..." -ForegroundColor Yellow
$configDir = "$env:ProgramData\ssh"
if (-not (Test-Path $configDir)) { New-Item -ItemType Directory -Force -Path $configDir | Out-Null }
$sshdConfig = "$configDir\sshd_config"
if (-not (Test-Path $sshdConfig)) {
    Copy-Item "$sshDir\sshd_config_default" $sshdConfig -ErrorAction SilentlyContinue
}
if (Test-Path $sshdConfig) {
    $cfg = Get-Content $sshdConfig
    if ($cfg -match '^\s*#?\s*PasswordAuthentication\s') {
        $cfg = $cfg -replace '^\s*#?\s*PasswordAuthentication\s.*', 'PasswordAuthentication yes'
    } else {
        $cfg += 'PasswordAuthentication yes'
    }
    Set-Content -Path $sshdConfig -Value $cfg -Encoding ASCII
    Write-Host "  PasswordAuthentication = yes" -ForegroundColor Green
}

# --- ติดตั้ง sshd เป็น Windows service ---
Write-Host "[4/6] ติดตั้ง/เริ่มบริการ sshd..." -ForegroundColor Yellow
$svc = Get-Service sshd -ErrorAction SilentlyContinue
if (-not $svc) {
    & "$sshDir\sshd.exe" install 2>&1 | Out-Null
    $svc = Get-Service sshd -ErrorAction SilentlyContinue
}
if ($svc) {
    Set-Service -Name sshd -StartupType 'Automatic'
    Start-Service sshd -ErrorAction SilentlyContinue
    Write-Host "  sshd status: $((Get-Service sshd).Status)" -ForegroundColor Green
} else {
    Write-Host "  ติดตั้ง sshd เป็น service ไม่ได้" -ForegroundColor Red
    exit 1
}

# --- เปิด firewall port 22 ---
Write-Host "[5/6] เปิด firewall port 22..." -ForegroundColor Yellow
if (-not (Get-NetFirewallRule -Name sshd -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -Name sshd -DisplayName 'OpenSSH Server (sshd)' `
        -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null
}
Write-Host "  firewall พร้อม" -ForegroundColor Green

# --- ตรวจ user + รหัสผ่าน ---
Write-Host "[6/6] ตรวจ user 'woraw' + ตั้งรหัสผ่าน..." -ForegroundColor Yellow
$user = Get-LocalUser -Name 'woraw' -ErrorAction SilentlyContinue
if ($user) {
    Write-Host "  user 'woraw' มีอยู่" -ForegroundColor Green
    # ตั้งรหัสผ่าน (ใช้เฉพาะถ้าต้องการรีเซ็ต)
    try {
        $p = Read-Host "  ตั้งรหัสผ่านให้ woraw หรือไม่? กด Enter เพื่อข้าม (ใช้รหัสเดิม)"
        if ($p) {
            net user woraw $p 2>&1 | Out-Null
            Write-Host "  ตั้งรหัสผ่านใหม่แล้ว" -ForegroundColor Green
        }
    } catch {}
} else {
    Write-Host "  user 'woraw' ไม่พบ" -ForegroundColor Yellow
}

# --- สรุป ---
Write-Host ""
Write-Host "=== เสร็จแล้ว! ===" -ForegroundColor Green
Write-Host "ทดสอบจาก Mac: ssh woraw@192.168.1.112" -ForegroundColor Cyan
Write-Host ""
