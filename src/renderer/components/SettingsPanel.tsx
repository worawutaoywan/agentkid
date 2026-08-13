import { useState, useEffect, type CSSProperties, type ReactNode } from 'react'
import { PANEL, PANEL_FONT, SIDE_PANEL_WIDTH } from '../panelChrome'
import type { AppSettings, ModelConfig } from '../types'
import {
  MODEL_PROVIDER_PRESETS,
  aliasForModelExample,
  isStockAlias,
  normalizeModelProvider,
  presetById,
  presetForModel,
  providerLabelForModel,
  type ModelProviderPreset
} from '../../shared/modelProvider'

interface SettingsPanelProps {
  open: boolean
  onClose: () => void
  models: ModelConfig[]
  currentModelId: string | null
  settings: AppSettings
  onSettingsChange: (patch: Partial<AppSettings>) => Promise<unknown>
  onSelectModel: (id: string) => void
  onAdd: (model: {
    alias: string
    model: string
    provider?: ModelConfig['provider']
    baseUrl?: string
    apiKey?: string
    description?: string
  }) => Promise<unknown>
  onUpdate: (id: string, patch: Partial<Omit<ModelConfig, 'id'>>) => Promise<unknown>
  onDelete: (id: string) => Promise<unknown>
}

interface FormState {
  preset: ModelProviderPreset
  alias: string
  model: string
  baseUrl: string
  apiKey: string
  description: string
}

const EMPTY: FormState = {
  preset: 'anthropic',
  alias: '',
  model: '',
  baseUrl: '',
  apiKey: '',
  description: ''
}

function AppVersionBlock() {
  const [version, setVersion] = useState('…')
  const [checking, setChecking] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    void window.claia.app.getVersion().then(setVersion).catch(() => setVersion('—'))
  }, [])

  const check = async () => {
    setChecking(true)
    setMsg(null)
    try {
      const r = await window.claia.app.checkUpdate()
      if (r.error && !r.latest) {
        setMsg(`ตรวจอัปเดตไม่สำเร็จ: ${r.error}`)
      } else if (r.updateAvailable) {
        setMsg(`มีเวอร์ชันใหม่ ${r.latest} (ตอนนี้ ${r.current})`)
      } else {
        setMsg(`เป็นเวอร์ชันล่าสุดแล้ว (${r.current})`)
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setChecking(false)
    }
  }

  return (
    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 12, color: C.mute }}>
        เวอร์ชันแอป{' '}
        <span style={{ color: C.accent, fontWeight: 650, fontFamily: 'ui-monospace, Menlo, monospace' }}>
          v{version}
        </span>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" onClick={() => void check()} disabled={checking} style={ghostBtn}>
          {checking ? 'กำลังตรวจ…' : 'ตรวจอัปเดต'}
        </button>
        <button
          type="button"
          onClick={() => window.claia.openExternal('https://agentkid.codeio.online/download')}
          style={ghostBtn}
        >
          หน้าดาวน์โหลด
        </button>
      </div>
      {msg ? <div style={{ fontSize: 11, color: C.soft, lineHeight: 1.45 }}>{msg}</div> : null}
    </div>
  )
}

const FONT = PANEL_FONT
const C = {
  ...PANEL,
  panel: '#18181b',
  elev: '#1e1e22'
}

const PRESET_URLS = new Set(
  MODEL_PROVIDER_PRESETS.map((p) => (p.defaultBaseUrl || '').replace(/\/+$/, '')).filter(Boolean)
)

export default function SettingsPanel({
  open,
  onClose,
  models,
  currentModelId,
  settings,
  onSettingsChange,
  onSelectModel,
  onAdd,
  onUpdate,
  onDelete
}: SettingsPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [creating, setCreating] = useState(true)

  useEffect(() => {
    if (!open) {
      setEditingId(null)
      setForm(EMPTY)
      setError(null)
      setNotice(null)
      setCreating(true)
      return
    }
    const preset = presetById('anthropic')
    setEditingId(null)
    setCreating(true)
    setError(null)
    setNotice(null)
    setForm({
      ...EMPTY,
      preset: preset.id,
      alias: preset.aliasPlaceholder,
      model: preset.modelPlaceholder
    })
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const activePreset = presetById(form.preset)

  const applyPreset = (presetId: ModelProviderPreset) => {
    const next = presetById(presetId)
    const prev = presetById(form.preset)
    const currentUrl = form.baseUrl.trim().replace(/\/+$/, '')
    const prevDefault = (prev.defaultBaseUrl || '').replace(/\/+$/, '')
    const shouldReplaceUrl =
      !currentUrl || currentUrl === prevDefault || PRESET_URLS.has(currentUrl)
    const prevIds = new Set([
      prev.modelPlaceholder,
      ...prev.modelExamples.map((ex) => ex.id)
    ])
    const shouldReplaceModel = !form.model.trim() || prevIds.has(form.model.trim())
    const nextModel = shouldReplaceModel ? next.modelPlaceholder : form.model
    const nextAlias = isStockAlias(form.alias)
      ? aliasForModelExample(nextModel, presetId) || next.aliasPlaceholder
      : form.alias
    setError(null)
    setForm((f) => ({
      ...f,
      preset: presetId,
      baseUrl: shouldReplaceUrl ? next.defaultBaseUrl || '' : f.baseUrl,
      model: nextModel,
      alias: nextAlias
    }))
  }

  const startEdit = (m: ModelConfig) => {
    setCreating(false)
    setEditingId(m.id)
    const provider = normalizeModelProvider(m.provider)
    setForm({
      preset: presetForModel(provider, m.baseUrl),
      alias: m.alias,
      model: m.model,
      baseUrl: m.baseUrl ?? '',
      apiKey: m.apiKey ?? '',
      description: m.description ?? ''
    })
    setError(null)
    setNotice(null)
  }

  const startCreate = () => {
    setCreating(true)
    setEditingId(null)
    const preset = presetById('anthropic')
    setForm({
      ...EMPTY,
      preset: preset.id,
      alias: preset.aliasPlaceholder,
      model: preset.modelPlaceholder
    })
    setError(null)
    setNotice(null)
  }

  const pickModelExample = (id: string, alias: string) => {
    setError(null)
    setNotice(null)
    setForm((f) => ({
      ...f,
      model: id,
      alias: isStockAlias(f.alias) ? alias : f.alias
    }))
  }

  const submit = async () => {
    setError(null)
    setNotice(null)
    if (!form.alias.trim()) return setError('กรุณาระบุชื่อที่แสดง')
    if (!form.model.trim()) return setError('กรุณาระบุรหัสโมเดล (เช่น gpt-4.1)')
    if (!form.apiKey.trim()) return setError('กรุณาวางคีย์ API')
    if (form.preset === 'openai-compatible' && !form.baseUrl.trim()) {
      return setError('หมวดอื่นๆ ต้องใส่ที่อยู่ API')
    }
    try {
      const preset = presetById(form.preset)
      const payload = {
        alias: form.alias.trim(),
        model: form.model.trim(),
        provider: preset.provider,
        baseUrl: form.baseUrl.trim() || undefined,
        apiKey: form.apiKey.trim() || undefined,
        description: form.description.trim() || undefined
      }
      if (editingId) {
        const updated = (await onUpdate(editingId, payload)) as ModelConfig | null
        const id = updated?.id || editingId
        const row =
          updated && typeof updated === 'object' && 'alias' in updated
            ? (updated as ModelConfig)
            : ({ id, ...payload } as ModelConfig)
        startEdit(row)
        setNotice(
          currentModelId === id
            ? 'บันทึกแล้ว · โมเดลนี้กำลังใช้กับแท็บปัจจุบัน (เซสชันจะรีเฟรชถ้าคีย์/ที่อยู่เปลี่ยน)'
            : 'บันทึกแล้ว · ยังไม่ได้สลับแท็บไปใช้โมเดลนี้ — กด «ใช้กับแท็บนี้» ถ้าต้องการ'
        )
      } else {
        const created = (await onAdd(payload)) as ModelConfig
        if (created?.id) {
          startEdit(created)
          setNotice('เพิ่มโมเดลแล้ว · ยังไม่ได้ใช้งาน — กด «ใช้กับแท็บนี้» เพื่อผูกกับแท็บปัจจุบัน')
        } else {
          setNotice('เพิ่มโมเดลแล้ว')
        }
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const remove = async (id: string) => {
    try {
      await onDelete(id)
      if (editingId === id) {
        setEditingId(null)
        setForm(EMPTY)
        setCreating(true)
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const formMode = creating || editingId === null

  return (
    <aside
      style={{
        width: SIDE_PANEL_WIDTH,
        background: C.bg,
        borderLeft: `1px solid ${C.line}`,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: FONT,
        color: C.text,
        flexShrink: 0
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '18px 20px 16px',
          borderBottom: `1px solid ${C.line}`,
          flexShrink: 0
        }}
      >
        <div
          style={{
            fontSize: 11,
            letterSpacing: '0.14em',
            color: C.accent,
            fontWeight: 600,
            marginBottom: 4
          }}
        >
          การตั้งค่า
        </div>
        <div style={{ fontSize: 18, fontWeight: 650, letterSpacing: '0.02em' }}>ตั้งค่าแอป</div>
        <AppVersionBlock />
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <Section title="ความปลอดภัย" hint="ควบคุมการอนุญาตเมื่อเอเจนต์ใช้เครื่องมือ">
          <ToggleRow
            checked={settings.skipPermissions}
            onChange={(v) => void onSettingsChange({ skipPermissions: v })}
            title="อนุญาตเครื่องมืออัตโนมัติ"
            danger
            description="ไม่ถามก่อนรันคำสั่งหรือแก้ไฟล์ ใช้เฉพาะโฟลเดอร์ที่เชื่อถือได้ การเปลี่ยนมีผลเมื่อเริ่มงานรอบใหม่"
          />
          <button type="button" onClick={() => void onSettingsChange({ setupComplete: false })} style={ghostBtn}>
            กลับไปตั้งค่าเริ่มต้น
          </button>
        </Section>

        <Section title="โมเดล" hint="เลือกหรือเพิ่มโมเดลสำหรับคุยและทำงาน">
          <button type="button" onClick={startCreate} style={formMode && !editingId ? addBtnActive : addBtn}>
            <span style={{ color: C.accent, fontWeight: 600 }}>+</span>
            <span>เพิ่มโมเดล</span>
          </button>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
            {models.map((m) => {
              const selected = editingId === m.id
              const active = m.id === currentModelId
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => startEdit(m)}
                  style={{
                    ...modelRow,
                    background: selected ? C.accentDim : C.elev,
                    borderColor: selected ? C.accentBorder : C.line
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: C.text }}>{m.alias}</span>
                    {active ? (
                      <span
                        style={{
                          fontSize: 10,
                          color: C.ok,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          letterSpacing: '0.04em'
                        }}
                      >
                        <span
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: '50%',
                            background: C.ok
                          }}
                        />
                        ใช้งานอยู่
                      </span>
                    ) : null}
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: C.mute,
                      marginTop: 4,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {providerLabelForModel(normalizeModelProvider(m.provider), m.baseUrl)}
                    {' · '}
                    {m.model}
                  </div>
                </button>
              )
            })}
            {models.length === 0 ? (
              <div style={{ fontSize: 12, color: C.mute, padding: '8px 2px' }}>
                ยังไม่มีโมเดล — กดเพิ่มโมเดลด้านบน
              </div>
            ) : null}
          </div>
        </Section>

        {/* Form */}
        <Section
          title={editingId ? 'แก้ไขโมเดล' : 'รายละเอียดโมเดล'}
          hint="Claude หรือ ChatGPT ใช้คีย์ตรงๆ · อื่นๆ ให้ใส่ที่อยู่ API เอง (เช่น Z.AI)"
          last
        >
          <Field label="ผู้ให้บริการ">
            <ProviderPicker value={form.preset} onChange={applyPreset} />
          </Field>
          <Field label="ชื่อที่แสดง">
            <input
              value={form.alias}
              onChange={(e) => {
                setError(null)
                setForm({ ...form, alias: e.target.value })
              }}
              placeholder={activePreset.aliasPlaceholder}
              style={inputStyle}
            />
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
                marginTop: 8
              }}
            >
              <span style={{ color: C.mute, fontSize: 11, alignSelf: 'center' }}>ตัวอย่างชื่อ</span>
              {activePreset.modelExamples.map((ex) => {
                const on = form.alias.trim() === ex.alias
                return (
                  <button
                    key={`alias-${ex.id}`}
                    type="button"
                    onClick={() => pickModelExample(ex.id, ex.alias)}
                    style={{
                      border: `1px solid ${on ? C.accentBorder : C.line}`,
                      background: on ? C.accentDim : 'rgba(0,0,0,0.2)',
                      color: on ? C.accent : C.soft,
                      borderRadius: 8,
                      padding: '4px 8px',
                      fontSize: 11,
                      cursor: 'pointer'
                    }}
                    title={`${ex.alias} → ${ex.id}`}
                  >
                    {ex.alias}
                  </button>
                )
              })}
            </div>
          </Field>
          <Field label="รหัสโมเดล">
            <input
              value={form.model}
              onChange={(e) => {
                setError(null)
                const nextModel = e.target.value
                const suggested = aliasForModelExample(nextModel, form.preset)
                setForm((f) => ({
                  ...f,
                  model: nextModel,
                  alias:
                    suggested && isStockAlias(f.alias) ? suggested : f.alias
                }))
              }}
              placeholder={activePreset.modelPlaceholder}
              style={inputStyle}
            />
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
                marginTop: 8
              }}
            >
              <span style={{ color: C.mute, fontSize: 11, alignSelf: 'center' }}>ตัวอย่างรหัส</span>
              {activePreset.modelExamples.map((ex) => {
                const on = form.model.trim() === ex.id
                return (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => pickModelExample(ex.id, ex.alias)}
                    style={{
                      border: `1px solid ${on ? C.accentBorder : C.line}`,
                      background: on ? C.accentDim : 'rgba(0,0,0,0.2)',
                      color: on ? C.accent : C.soft,
                      borderRadius: 8,
                      padding: '4px 8px',
                      fontSize: 11,
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      cursor: 'pointer'
                    }}
                    title={`${ex.alias} (${ex.id})`}
                  >
                    {ex.id}
                  </button>
                )
              })}
            </div>
          </Field>
          <Field label="ที่อยู่ API" optional={form.preset !== 'openai-compatible'}>
            <input
              value={form.baseUrl}
              onChange={(e) => {
                setError(null)
                setForm({ ...form, baseUrl: e.target.value })
              }}
              placeholder={
                form.preset === 'openai-compatible'
                  ? activePreset.baseUrlPlaceholder
                  : `${activePreset.baseUrlPlaceholder} · เว้นว่างได้`
              }
              style={inputStyle}
            />
          </Field>
          <Field
            label="คีย์ API"
            optional={false}
          >
            <input
              type="password"
              value={form.apiKey}
              onChange={(e) => {
                setError(null)
                setForm({ ...form, apiKey: e.target.value })
              }}
              placeholder={
                form.preset === 'anthropic'
                  ? 'คีย์ Anthropic'
                  : form.preset === 'openai-native'
                    ? 'คีย์ OpenAI'
                    : 'วางคีย์ที่นี่'
              }
              style={inputStyle}
            />
          </Field>
          <Field label="คำอธิบาย" optional>
            <input
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="หมายเหตุสั้นๆ (ถ้าต้องการ)"
              style={inputStyle}
            />
          </Field>

          {error ? (
            <div style={{ color: C.danger, fontSize: 12, marginBottom: 10 }}>{error}</div>
          ) : null}
          {notice ? (
            <div
              style={{
                color: C.ok,
                fontSize: 12,
                marginBottom: 10,
                lineHeight: 1.45,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(111,191,154,0.1)',
                border: '1px solid rgba(111,191,154,0.28)'
              }}
            >
              {notice}
            </div>
          ) : null}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            <button type="button" onClick={() => void submit()} style={primaryBtn}>
              {editingId ? 'บันทึกการแก้ไข' : 'เพิ่มโมเดล'}
            </button>
            {editingId ? (
              <>
                {currentModelId === editingId ? (
                  <span
                    style={{
                      ...secondaryBtn,
                      display: 'inline-flex',
                      alignItems: 'center',
                      opacity: 0.85,
                      cursor: 'default',
                      color: C.ok,
                      borderColor: 'rgba(111,191,154,0.4)'
                    }}
                  >
                    ใช้กับแท็บนี้อยู่
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectModel(editingId)
                      setNotice('สลับโมเดลของแท็บปัจจุบันแล้ว · แท็บอื่นไม่เปลี่ยน')
                    }}
                    style={secondaryBtn}
                    title="ผูกโมเดลนี้กับแท็บที่เปิดอยู่ตอนนี้เท่านั้น"
                  >
                    ใช้กับแท็บนี้
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void remove(editingId)}
                  style={{ ...secondaryBtn, color: C.danger, borderColor: 'rgba(216,138,122,0.45)' }}
                >
                  ลบ
                </button>
              </>
            ) : null}
          </div>
          <div style={{ fontSize: 11, color: C.mute, marginTop: 10, lineHeight: 1.45 }}>
            «เพิ่ม/บันทึก» แค่เก็บในรายการ · «ใช้กับแท็บนี้» ถึงจะผูกกับแท็บปัจจุบัน · ไม่สลับแท็บอื่น
          </div>
        </Section>
      </div>
    </aside>
  )
}

function Section({
  title,
  hint,
  children,
  last
}: {
  title: string
  hint?: string
  children: ReactNode
  last?: boolean
}) {
  return (
    <section
      style={{
        padding: '18px 20px 20px',
        borderBottom: last ? 'none' : `1px solid ${C.line}`
      }}
    >
      <div style={{ marginBottom: 14 }}>
        <div
          style={{
            fontSize: 11,
            fontWeight: 650,
            letterSpacing: '0.12em',
            color: C.soft,
            textTransform: 'uppercase'
          }}
        >
          {title}
        </div>
        {hint ? (
          <div style={{ fontSize: 11, color: C.mute, marginTop: 4, lineHeight: 1.4 }}>{hint}</div>
        ) : null}
      </div>
      {children}
    </section>
  )
}

function ToggleRow({
  checked,
  onChange,
  title,
  description,
  danger
}: {
  checked: boolean
  onChange: (v: boolean) => void
  title: string
  description: string
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 14,
        textAlign: 'left',
        background: C.elev,
        border: `1px solid ${checked ? C.accentBorder : C.line}`,
        borderRadius: 10,
        padding: '12px 12px',
        cursor: 'pointer',
        fontFamily: FONT,
        color: C.text
      }}
    >
      <span style={{ minWidth: 0 }}>
        <span
          style={{
            display: 'block',
            fontSize: 13,
            fontWeight: 600,
            color: danger && checked ? C.danger : C.text
          }}
        >
          {title}
        </span>
        <span style={{ display: 'block', fontSize: 11, color: C.mute, marginTop: 4, lineHeight: 1.45 }}>
          {description}
        </span>
      </span>
      <span
        aria-hidden
        style={{
          width: 38,
          height: 22,
          borderRadius: 999,
          background: checked ? (danger ? 'rgba(216,138,122,0.35)' : C.accentDim) : '#2a2a2e',
          border: `1px solid ${checked ? (danger ? 'rgba(216,138,122,0.55)' : C.accentBorder) : C.line}`,
          position: 'relative',
          flexShrink: 0,
          marginTop: 1,
          transition: 'background 120ms ease'
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 2,
            left: checked ? 18 : 2,
            width: 16,
            height: 16,
            borderRadius: '50%',
            background: checked ? (danger ? C.danger : C.accent) : C.soft,
            transition: 'left 120ms ease, background 120ms ease'
          }}
        />
      </span>
    </button>
  )
}

function Field({
  label,
  optional,
  children
}: {
  label: string
  optional?: boolean
  children: ReactNode
}) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          gap: 8,
          marginBottom: 6
        }}
      >
        <label style={{ fontSize: 11, color: C.soft, letterSpacing: '0.04em' }}>{label}</label>
        {optional ? <span style={{ fontSize: 10, color: C.mute }}>ไม่บังคับ</span> : null}
      </div>
      {children}
    </div>
  )
}

function ProviderPicker({
  value,
  onChange
}: {
  value: ModelProviderPreset
  onChange: (id: ModelProviderPreset) => void
}) {
  return (
    <div
      role="listbox"
      aria-label="ผู้ให้บริการ"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: 8
      }}
    >
      {MODEL_PROVIDER_PRESETS.map((p) => {
        const on = value === p.id
        return (
          <button
            key={p.id}
            type="button"
            role="option"
            aria-selected={on}
            onClick={() => onChange(p.id)}
            style={{
              textAlign: 'left',
              padding: '10px 11px',
              borderRadius: 10,
              border: `1px solid ${on ? C.accentBorder : C.line}`,
              background: on
                ? 'linear-gradient(165deg, rgba(196,165,116,0.18) 0%, rgba(196,165,116,0.06) 100%)'
                : C.elev,
              boxShadow: on ? 'inset 0 1px 0 rgba(255,255,255,0.06)' : 'none',
              cursor: 'pointer',
              fontFamily: FONT,
              color: C.text,
              transition: 'border-color 120ms ease, background 120ms ease'
            }}
          >
            <div
              style={{
                fontSize: 13,
                fontWeight: 650,
                letterSpacing: '0.02em',
                color: on ? C.accent : C.text
              }}
            >
              {p.label}
            </div>
            <div
              style={{
                marginTop: 3,
                fontSize: 10.5,
                lineHeight: 1.35,
                color: C.mute
              }}
            >
              {p.blurb}
            </div>
          </button>
        )
      })}
    </div>
  )
}

const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  background: C.elev,
  color: C.text,
  border: `1px solid ${C.line}`,
  borderRadius: 8,
  padding: '9px 11px',
  fontSize: 13,
  fontFamily: FONT,
  outline: 'none'
}

const primaryBtn: CSSProperties = {
  background: C.accent,
  color: '#1a1510',
  border: 'none',
  borderRadius: 8,
  padding: '8px 16px',
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: '0.04em',
  fontFamily: FONT
}

const secondaryBtn: CSSProperties = {
  background: 'transparent',
  border: `1px solid ${C.line}`,
  borderRadius: 8,
  padding: '8px 14px',
  cursor: 'pointer',
  fontSize: 12,
  fontFamily: FONT,
  color: C.soft
}

const ghostBtn: CSSProperties = {
  marginTop: 12,
  width: '100%',
  background: 'transparent',
  border: `1px solid ${C.line}`,
  color: C.soft,
  borderRadius: 8,
  padding: '9px 12px',
  fontSize: 12,
  cursor: 'pointer',
  fontFamily: FONT,
  letterSpacing: '0.02em'
}

const addBtn: CSSProperties = {
  width: '100%',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  background: C.elev,
  border: `1px dashed ${C.line}`,
  borderRadius: 10,
  padding: '11px 12px',
  cursor: 'pointer',
  fontFamily: FONT,
  color: C.soft,
  fontSize: 13
}

const addBtnActive: CSSProperties = {
  ...addBtn,
  background: C.accentDim,
  border: `1px solid ${C.accentBorder}`,
  color: C.text
}

const modelRow: CSSProperties = {
  width: '100%',
  textAlign: 'left',
  borderRadius: 10,
  border: '1px solid',
  padding: '11px 12px',
  cursor: 'pointer',
  fontFamily: FONT
}
