/** Slash commands for AGENTKID Cline SDK chat (mirrors common Cline CLI/TUI commands). */

export type SlashResult =
  | { handled: true; message: string; action?: SlashAction }
  | { handled: false }

export type SlashAction =
  | { type: 'mode'; mode: 'act' | 'plan' }
  | { type: 'clear' }
  | { type: 'new' }
  | { type: 'undo' }
  | { type: 'abort' }
  | { type: 'mcp' }
  | { type: 'settings' }
  | { type: 'models' }
  | { type: 'history' }
  | { type: 'help' }

const HELP_TEXT = `คำสั่งลัด —

  /help              แสดงความช่วยเหลือนี้
  /plan              สลับเป็นโหมดวางแผน
  /act               สลับเป็นโหมดลงมือทำ
  /clear  /new       เริ่มเซสชันใหม่ (ล้างแชท)
  /undo              ย้อนจุดบันทึกล่าสุด
  /abort             หยุดงานที่กำลังรัน
  /mcp               เปิด/ปิดแผงเครื่องมือเพิ่มเติม
  /cwd  /whereami    แสดงโฟลเดอร์ทำงาน
  /tools             สรุปเครื่องมือที่เปิดใช้
  /settings          เปิดการตั้งค่า
  /models            เปิดการตั้งค่า → โมเดล
  /history           เปิดประวัติเซสชัน

คีย์ลัด: Tab = สลับโหมด · Esc = หยุด (ตอนทำงาน) · / = คำสั่ง`

export function parseSlashInput(raw: string): { cmd: string; rest: string } | null {
  const text = raw.trim()
  if (!text.startsWith('/')) return null
  const m = /^\/([a-zA-Z0-9_-]+)(?:\s+(.*))?$/s.exec(text)
  if (!m) return null
  return { cmd: m[1].toLowerCase(), rest: (m[2] || '').trim() }
}

export function resolveSlash(
  raw: string,
  ctx: { cwd: string; mode: 'act' | 'plan' }
): SlashResult {
  const parsed = parseSlashInput(raw)
  if (!parsed) return { handled: false }

  switch (parsed.cmd) {
    case 'help':
    case 'h':
    case '?':
      return { handled: true, message: HELP_TEXT, action: { type: 'help' } }
    case 'plan':
      return {
        handled: true,
        message: ctx.mode === 'plan' ? 'อยู่โหมดวางแผนอยู่แล้ว' : 'สลับเป็นโหมดวางแผน…',
        action: { type: 'mode', mode: 'plan' }
      }
    case 'act':
      return {
        handled: true,
        message: ctx.mode === 'act' ? 'อยู่โหมดลงมือทำอยู่แล้ว' : 'สลับเป็นโหมดลงมือทำ…',
        action: { type: 'mode', mode: 'act' }
      }
    case 'clear':
    case 'new':
    case 'newtask':
      return {
        handled: true,
        message: 'เริ่มเซสชันใหม่…',
        action: { type: parsed.cmd === 'clear' ? 'clear' : 'new' }
      }
    case 'undo':
      return { handled: true, message: 'ย้อนจุดบันทึก…', action: { type: 'undo' } }
    case 'abort':
    case 'q':
      return { handled: true, message: 'หยุดงาน…', action: { type: 'abort' } }
    case 'mcp':
      return { handled: true, action: { type: 'mcp' } }
    case 'cwd':
    case 'whereami':
      return { handled: true, message: `โฟลเดอร์ทำงาน: ${ctx.cwd}` }
    case 'tools':
      return {
        handled: true,
        message:
          'เครื่องมือ: อ่าน/ค้นหา/เทอร์มินัล/แก้ไฟล์/ดึงเว็บ/สกิล/ถาม + เอเจนต์ย่อย/ทีม + เครื่องมือเพิ่มเติม\n' +
          'โหมดปัจจุบัน: ' +
          (ctx.mode === 'plan' ? 'วางแผน' : 'ลงมือทำ') +
          '\nเบราว์เซอร์ในระบบนี้ = ดึงเนื้อหาเว็บ (+ เครื่องมือเพิ่มเติมถ้ามี)'
      }
    case 'settings':
      return { handled: true, message: 'เปิดการตั้งค่า…', action: { type: 'settings' } }
    case 'models':
    case 'model':
      return { handled: true, message: 'เปิดรายการโมเดล…', action: { type: 'models' } }
    case 'history':
    case 'archive':
      return { handled: true, message: 'เปิดประวัติเซสชัน…', action: { type: 'history' } }
    case 'exit':
    case 'quit':
      return {
        handled: true,
        message: 'ไม่มีคำสั่ง /exit — ปิดแท็บหรือเปิดการตั้งค่าจากแถบด้านบน'
      }
    default:
      return {
        handled: true,
        message: `ไม่รู้จัก /${parsed.cmd} — พิมพ์ /help เพื่อดูรายการ`
      }
  }
}

/** Slash suggestions when input starts with `/`. */
export const SLASH_SUGGESTIONS = [
  '/help',
  '/plan',
  '/act',
  '/clear',
  '/new',
  '/undo',
  '/abort',
  '/mcp',
  '/cwd',
  '/tools',
  '/settings',
  '/models',
  '/history'
] as const
