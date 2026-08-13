import { BRAND } from '../brand'
import type { AppSettings, ModelConfig } from '../types'

interface WelcomeSetupProps {
  cwd: string
  models: ModelConfig[]
  selectedModelId: string | null
  settings: AppSettings
  onPickFolder: () => void
  onSelectModel: (id: string) => void
  onSettingsChange: (patch: Partial<AppSettings>) => Promise<unknown>
  onStart: () => void
}

function shortPath(cwd: string): string {
  return cwd
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^C:\\Users\\[^\\]+/i, '~')
    .replace(/^\/home\/[^/]+/, '~')
}

export default function WelcomeSetup({
  cwd,
  models,
  selectedModelId,
  settings,
  onPickFolder,
  onSelectModel,
  onSettingsChange,
  onStart
}: WelcomeSetupProps) {
  const canStart = Boolean(cwd) && models.length > 0 && Boolean(selectedModelId)

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#1e1e1e',
        color: '#e4e4e4',
        fontFamily: 'system-ui',
        padding: 32
      }}
    >
      <div style={{ maxWidth: 520, width: '100%' }}>
        <div style={{ fontSize: 22, fontWeight: 650, letterSpacing: 0.5, marginBottom: 8 }}>
          {BRAND.name}
        </div>
        <div style={{ fontSize: 13, color: '#888', marginBottom: 28, lineHeight: 1.5 }}>
          {BRAND.setupLead}
        </div>

        <section style={{ marginBottom: 22 }}>
          <div style={{ fontSize: 12, color: '#c8c8c8', marginBottom: 8, fontWeight: 600 }}>
            พื้นที่ทำงาน
          </div>
          <button
            onClick={onPickFolder}
            style={{
              width: '100%',
              textAlign: 'left',
              background: '#252526',
              border: '1px solid #505050',
              borderRadius: 6,
              padding: '12px 14px',
              color: '#e4e4e4',
              cursor: 'pointer',
              fontFamily: 'system-ui',
              fontSize: 13
            }}
          >
            <div style={{ color: '#888', fontSize: 11, marginBottom: 4 }}>เลือกโฟลเดอร์โปรเจกต์</div>
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {shortPath(cwd)}
            </div>
          </button>
        </section>

        <section style={{ marginBottom: 22 }}>
          <div style={{ fontSize: 12, color: '#c8c8c8', marginBottom: 8, fontWeight: 600 }}>
            โมเดล
          </div>
          <div style={{ fontSize: 11, color: '#888', marginBottom: 8, lineHeight: 1.4 }}>
            เพิ่มโมเดลพร้อมคีย์ API ในแผงตั้งค่าด้านขวา — จำเป็นก่อนเริ่มต้น
          </div>
          {models.length === 0 ? (
            <div
              style={{
                fontSize: 12,
                color: '#c4a574',
                background: '#252526',
                border: '1px solid #3a3a3a',
                borderRadius: 6,
                padding: '12px 14px',
                lineHeight: 1.45
              }}
            >
              ยังไม่มีโมเดล — กด «เพิ่มโมเดล» ในแผงตั้งค่าด้านขวา แล้วกลับมาเลือกที่นี่
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {models.map((m) => {
                const active = m.id === selectedModelId
                return (
                  <button
                    key={m.id}
                    onClick={() => onSelectModel(m.id)}
                    style={{
                      textAlign: 'left',
                      background: active ? '#094771' : '#252526',
                      border: `1px solid ${active ? '#1177bb' : '#3a3a3a'}`,
                      borderRadius: 6,
                      padding: '10px 12px',
                      color: '#e4e4e4',
                      cursor: 'pointer',
                      fontFamily: 'system-ui'
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{m.alias}</div>
                    <div style={{ fontSize: 11, color: '#888', marginTop: 2 }}>{m.model}</div>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <section style={{ marginBottom: 28 }}>
          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.skipPermissions}
              onChange={(e) => void onSettingsChange({ skipPermissions: e.target.checked })}
              style={{ marginTop: 2 }}
            />
            <span>
              <div style={{ fontSize: 12 }}>อนุญาตเครื่องมืออัตโนมัติ</div>
              <div style={{ fontSize: 11, color: '#888', marginTop: 2, lineHeight: 1.4 }}>
                ไม่ถามก่อนรันคำสั่งหรือแก้ไฟล์ ใช้เฉพาะโฟลเดอร์ที่เชื่อถือได้
              </div>
            </span>
          </label>
        </section>

        <button
          onClick={onStart}
          disabled={!canStart}
          style={{
            background: canStart ? '#0e639c' : '#3a3a3a',
            color: canStart ? '#fff' : '#888',
            border: 'none',
            borderRadius: 6,
            padding: '10px 20px',
            fontSize: 14,
            cursor: canStart ? 'pointer' : 'default',
            fontFamily: 'system-ui',
            fontWeight: 600
          }}
        >
          เริ่มต้น
        </button>
      </div>
    </div>
  )
}
