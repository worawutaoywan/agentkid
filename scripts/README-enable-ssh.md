# วิธีเปิด SSH บนเครื่อง Windows 112 (เพื่อ compile AgentKID)

เครื่อง Windows `192.168.1.112` (user: `woraw`) จะใช้ compile AgentKID (`cliai`)
ต้องเปิด SSH ก่อน เพราะ build เป็น Electron app ที่มี `node-pty` (native module) —
cross-compile จาก Mac → Windows ไม่ได้ ต้อง build บน Windows จริง

## ไฟล์ในโฟลเดอร์นี้

| ไฟล์ | ไว้ทำอะไร |
|------|----------|
| `enable-ssh-windows.ps1` | สคริปต์หลัก — เปิด OpenSSH Server บน Windows |
| `run-enable-ssh.bat` | wrapper — double-click แล้วยกระดับเป็น Admin อัตโนมัติ |

---

## ขั้นตอนที่ 1: เอาสคริปต์เข้าไปยังเครื่อง Windows 112

เครื่อง 112 ตอนนี้ปิด SSH/RDP/WinRM หมด มีแค่ IIS (read-only) และ SMB (auth ไม่ผ่าน)
จึงต้องเอาสคริปต์เข้าไปด้วย **วิธีใดวิธีหนึ่ง**:

### ทางเลือก ก: คัดลอกด้วย USB (ง่ายสุด แนะนำ)
1. เสียบ USB เข้าเครื่อง Mac
2. คัดลอก 2 ไฟล์นี้ไปยัง USB:
   - `/Users/worawutaoywan/opendesk/cliai/scripts/enable-ssh-windows.ps1`
   - `/Users/worawutaoywan/opendesk/cliai/scripts/run-enable-ssh.bat`
3. เสียบ USB ไปเครื่อง Windows 112 แล้วคัดลอกลงเครื่อง (เช่นไว้ที่ `Desktop`)

### ทางเลือก ข: คัดลอกผ่านเครือข่าย (ถ้า SMB auth ผ่านได้)
```bash
# บน Mac — ลอง mount SMB ของเครื่อง 112
mkdir -p /tmp/smb112
mount_smbfs 'smb://woraw:222555@192.168.1.112/C$' /tmp/smb112
# ถ้าเข้าได้ คัดลอกไฟล์เข้าไป:
cp /Users/worawutaoywan/opendesk/cliai/scripts/enable-ssh-windows.ps1 /tmp/smb112/
cp /Users/worawutaoywan/opendesk/cliai/scripts/run-enable-ssh.bat /tmp/smb112/
umount /tmp/smb112
```
(ถ้า mount ไม่ได้ → ใช้ทางเลือก ก แทน)

### ทางเลือก ค: พิมพ์คำสั่งเองบนเครื่อง 112 (ไม่ต้องส่งไฟล์)
นั่งหน้าเครื่อง 112 เปิด PowerShell (Admin) แล้วรันคำสั่งในหัวข้อถัดไปโดยตรง

---

## ขั้นตอนที่ 2: รันสคริปต์บนเครื่อง Windows 112

### วิธีง่าย: double-click `run-enable-ssh.bat`
1. ไปที่โฟลเดอร์ที่เก็บไฟล์ (เช่น `Desktop`)
2. **double-click** `run-enable-ssh.bat`
3. หน้าต่าง UAC ขึ้นมา → กด **Yes**
4. รอจนเห็นข้อความ `=== เสร็จแล้ว! ===`

### วิธีพิมพ์เอง (ถ้าไม่ได้ส่งไฟล์เข้าไป)
เปิด **PowerShell ในฐานะ Administrator** (คลิกขวา → Run as Administrator) แล้วรันทีละบรรทัด:

```powershell
# 1. ติดตั้ง OpenSSH Server
Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0

# 2. เริ่มบริการ + auto-start
Start-Service sshd
Set-Service -Name sshd -StartupType 'Automatic'

# 3. เปิด firewall port 22
New-NetFirewallRule -Name sshd -DisplayName 'OpenSSH Server (sshd)' `
    -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22

# 4. ยืนยันรหัสผ่านของ user woraw
net user woraw 222555
```

---

## ขั้นตอนที่ 3: ทดสอบจากเครื่อง Mac

เมื่อรันสคริปต์เสร็จแล้ว กลับมาที่เครื่อง Mac แล้วบอกผม ผมจะทดสอบ:

```bash
ssh woraw@192.168.1.112
# รหัสผ่าน: 222555
```

ถ้าเข้าได้ → ส่ง source + build AgentKID ได้เลย

---

## สถานะปัจจุบันของเครื่อง 112 (สแกนแล้ว)

| Port | บริการ | สถานะ |
|------|--------|-------|
| 22 | SSH | ❌ ปิด (ต้องเปิด) |
| 80 | IIS | ✅ เปิด (แต่อัปโหลดไม่ได้) |
| 135 | RPC | ✅ เปิด |
| 139/445 | SMB | ✅ เปิด (auth ไม่ผ่าน) |
| 3389 | RDP | ❌ ปิด |
| 5985/5986 | WinRM | ❌ ปิด |
| 8080 | (Go service) | ✅ เปิด (ไม่เกี่ยวข้อง) |
