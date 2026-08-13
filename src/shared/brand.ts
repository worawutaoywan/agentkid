/** Product copy — formal tone only. Shared by main + renderer. */
export const BRAND = {
  name: 'AGENTKID',
  taglineTh: 'เอเจนต์ AI บนเดสก์ท็อป สำหรับทำงานและเขียนโปรแกรม',
  taglineEn: 'Desktop AI agent for work and programming',
  setupLead: 'กำหนดพื้นที่ทำงานและโมเดลก่อนเริ่มต้น',
  aboutCopyright: 'AGENTKID',
  disclaimerTh:
    'AGENTKID เป็นเอเจนต์ AI บนเดสก์ท็อป ผู้ใช้เป็นผู้ตั้งค่าผู้ให้บริการอนุมานและยอมรับข้อกำหนดที่เกี่ยวข้องเอง',
  disclaimerEn:
    'AGENTKID is a desktop AI agent. The user configures the inference provider and accepts the relevant terms.'
} as const

export const ABOUT_CREDITS = `${BRAND.taglineEn}\n${BRAND.taglineTh}\n\n${BRAND.disclaimerEn}`
