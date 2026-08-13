/** Single in-app runtime — Claude Code / Cline CLI removed. */
export type AgentEngine = 'cline-sdk'

export const DEFAULT_AGENT_ENGINE: AgentEngine = 'cline-sdk'

/** Map legacy stored values to the only supported engine. */
export function normalizeAgentEngine(_value?: unknown): AgentEngine {
  return 'cline-sdk'
}

export const AGENT_ENGINE_LABEL: Record<AgentEngine, string> = {
  'cline-sdk': 'AGENTKID'
}

export const AGENT_ENGINE_DESC: Record<AgentEngine, string> = {
  'cline-sdk': 'เอเจนต์ในแอป — อนุมัติเครื่องมือและย้อนจุดบันทึกได้'
}

export const AGENT_ENGINE_OPTIONS: ReadonlyArray<{
  id: AgentEngine
  title: string
  desc: string
}> = [
  {
    id: 'cline-sdk',
    title: AGENT_ENGINE_LABEL['cline-sdk'],
    desc: AGENT_ENGINE_DESC['cline-sdk']
  }
]

export function usesPtyEngine(_engine: AgentEngine): boolean {
  return false
}

export function usesClineSdkEngine(_engine: AgentEngine): boolean {
  return true
}
