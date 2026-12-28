/** File rules used by both the browser (early feedback) and the server (enforcement). */
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024
export const MAX_FILES = 5
export const MAX_TEXT_CHARS = 400_000
export const MIN_QUESTIONS = 5
export const MAX_QUESTIONS = 30

const OOXML = 'application/vnd.openxmlformats-officedocument'
const ODF = 'application/vnd.oasis.opendocument'

/** Uploaded to Gemini, which reads these formats natively. */
export const UPLOAD_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: `${OOXML}.wordprocessingml.document`,
  doc: 'application/msword',
  odt: `${ODF}.text`,
  pptx: `${OOXML}.presentationml.presentation`,
  ppt: 'application/vnd.ms-powerpoint',
  odp: `${ODF}.presentation`,
  xlsx: `${OOXML}.spreadsheetml.sheet`,
  xls: 'application/vnd.ms-excel',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

/** Read in the browser and sent as plain text. */
export const TEXT_TYPES = ['txt', 'md', 'csv', 'html', 'htm']

export const ACCEPT = [...Object.keys(UPLOAD_TYPES), ...TEXT_TYPES].map((e) => `.${e}`).join(',')

export const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/** Code, name used in the prompt, and name shown in the menu. An empty choice means the language of the notes. */
export const LANGUAGES = [
  ['en', 'English', 'English'],
  ['hi', 'Hindi', 'हिन्दी'],
  ['ne', 'Nepali', 'नेपाली'],
  ['bn', 'Bengali', 'বাংলা'],
  ['gu', 'Gujarati', 'ગુજરાતી'],
  ['kn', 'Kannada', 'ಕನ್ನಡ'],
  ['ml', 'Malayalam', 'മലയാളം'],
  ['mr', 'Marathi', 'मराठी'],
  ['pa', 'Punjabi', 'ਪੰਜਾਬੀ'],
  ['ta', 'Tamil', 'தமிழ்'],
  ['te', 'Telugu', 'తెలుగు'],
  ['ur', 'Urdu', 'اردو'],
  ['ar', 'Arabic', 'العربية'],
  ['zh', 'Simplified Chinese', '简体中文'],
  ['fr', 'French', 'Français'],
  ['de', 'German', 'Deutsch'],
  ['id', 'Indonesian', 'Bahasa Indonesia'],
  ['ja', 'Japanese', '日本語'],
  ['ko', 'Korean', '한국어'],
  ['pt', 'Portuguese', 'Português'],
  ['ru', 'Russian', 'Русский'],
  ['es', 'Spanish', 'Español'],
] as const

export type Difficulty = 'easy' | 'medium' | 'hard'

export interface Question {
  topic: string
  question: string
  options: string[]
  answer: number
  explanation: string
}
export interface Quiz {
  title: string
  questions: Question[]
}
export interface Model {
  id: string
  name: string
  note: string
}
export interface SiteConfig {
  ready: boolean
  models: Model[]
  remaining: number
  perHour: number
}
