/**
 * Strip third-party vendor names from user-visible copy.
 * Internal engine ids / IPC may still say cline — never show that in UI.
 */
export function scrubVendorNames(text: string): string {
  return String(text || '')
    .replace(/Model\s*Harbor/gi, 'ผู้ให้บริการ')
    .replace(/Cline\s*SDK/gi, 'AGENTKID')
    .replace(/Cline\s*CLI/gi, 'โหมดเทอร์มินัล')
    .replace(/\bCline\b/gi, 'AGENTKID')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Map provider auth failures to short Thai guidance (hide raw key material). */
export function humanizeProviderError(text: string): string {
  const raw = scrubVendorNames(text)
  if (!raw) return raw

  // Mid-stream drop often arrives as a huge litellm/aiohttp traceback wrapped in
  // "JSON parsing failed" — surface a short actionable message instead.
  if (
    /connection closed|clientconnectionerror|remoteprotocolerror|server disconnected|econnreset|socket hang up|network error|fetch failed/i.test(
      raw
    ) ||
    (/json parsing failed/i.test(raw) &&
      /connection closed|litellm|aiohttp|httpx|traceback/i.test(raw))
  ) {
    return (
      'การเชื่อมต่อกับผู้ให้บริการโมเดลหลุดกลางทาง — ' +
      'ลองส่งข้อความเดิมอีกครั้ง หรือสลับโมเดลชั่วคราว แล้วกลับมาใช้ GLM อีกที'
    )
  }
  if (/json parsing failed|expected ':' after property name|unexpected token.*json/i.test(raw)) {
    return (
      'คำตอบจากโมเดลมาไม่ครบ (JSON เสีย) — มักเกิดเมื่อสตรีมขาดกลางคัน ' +
      'ลองส่งอีกครั้ง หรือย่อคำสั่งให้สั้นลง'
    )
  }
  if (
    /und_err_headers_timeout|headers timeout error/i.test(raw) ||
    (/cannot connect to api/i.test(raw) && /timeout/i.test(raw))
  ) {
    return (
      'หมดเวลารอส่วนหัวจากผู้ให้บริการโมเดลหลังเรียกเครื่องมือ — ' +
      'มักเกิดเมื่อ API ช้าหรือเน็ตสะดุด กดทำต่อ หรือส่งข้อความเดิมอีกครั้ง'
    )
  }
  if (/timeout|timed?\s*out|deadline exceeded/i.test(raw)) {
    return 'หมดเวลารอผู้ให้บริการโมเดล — ลองส่งอีกครั้ง หรือตรวจเน็ต'
  }
  if (/rate.?limit|too many requests|429/i.test(raw)) {
    return 'ผู้ให้บริการจำกัดอัตราเรียกชั่วคราว — รอสักครู่แล้วลองใหม่'
  }

  if (/incorrect api key|invalid api key|invalid_api_key|authentication|unauthorized|401/i.test(raw)) {
    // Z.AI / non-OpenAI keys misrouted to api.openai.com
    if (
      /platform\.openai\.com/i.test(raw) &&
      !/\bsk-(?:proj-)?[A-Za-z0-9]/i.test(raw) &&
      /\b[a-f0-9]{8,}\*{4,}/i.test(raw)
    ) {
      return (
        'คีย์ถูกส่งไป OpenAI ผิดที่ — โมเดลหมวดอื่นๆ ต้องมีที่อยู่ API (เช่น Z.AI) ' +
        'ตรวจตั้งค่า → โมเดล แล้วเริ่มเซสชันใหม่'
      )
    }
    if (/openai|sk-proj|sk-|platform\.openai\.com/i.test(raw)) {
      return (
        'คีย์ OpenAI ไม่ถูกต้องหรือใช้ไม่ได้ — ' +
        'สร้างคีย์ใหม่ที่ platform.openai.com/api-keys แล้ววางใหม่ในการตั้งค่า → โมเดล ' +
        '(ตรวจว่าคัดลอกครบ และบัญชีมีเครดิต)'
      )
    }
    if (/anthropic|x-api-key/i.test(raw)) {
      return (
        'คีย์ Anthropic ไม่ถูกต้องหรือใช้ไม่ได้ — ' +
        'สร้างคีย์ใหม่ที่ console.anthropic.com แล้ววางใหม่ในการตั้งค่า → โมเดล'
      )
    }
    return 'คีย์ API ไม่ถูกต้องหรือใช้ไม่ได้ — ตรวจคีย์ในตั้งค่า → โมเดล แล้วเริ่มเซสชันใหม่'
  }
  if (/insufficient[_ ]?(quota|balance)|billing|payment|resource package|recharge/i.test(raw)) {
    return 'ยอดหรือแพ็กเกจของผู้ให้บริการไม่พอ — เติมเครดิตหรือสลับโมเดลอื่น'
  }
  if (/content_type is invalid|content\.type is invalid|allowed values:\s*\['text'\]|allowed values:\s*\["text"\]/i.test(raw)) {
    return (
      'โมเดลข้อความของ Z.AI ไม่รับรูปโดยตรง — แนบรูปแล้วแอปจะสลับไป glm-5v-turbo อัตโนมัติ ' +
      'หรือเลือก GLM 5V Turbo / Claude / GPT ที่รองรับภาพ'
    )
  }

  let cleaned = raw
    .replace(/\bsk-proj-[A-Za-z0-9_\-*]{8,}/g, 'sk-proj-…')
    .replace(/\bsk-[A-Za-z0-9_\-]{8,}/g, 'sk-…')
  // Drop huge Python/litellm dumps if anything slipped through.
  if (cleaned.length > 420 || /Traceback \(most recent call last\)/i.test(cleaned)) {
    const firstLine = cleaned.split(/\n/).map((l) => l.trim()).find(Boolean) || cleaned
    return firstLine.length > 280 ? `${firstLine.slice(0, 280)}…` : firstLine
  }
  return cleaned
}
