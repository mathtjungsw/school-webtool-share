export const toolTitles = { ocr: '봉사활동 스캔 판독', pdf: 'PDF 정밀 텍스트 추출' } as const
export type ToolId = keyof typeof toolTitles
export interface ToolStatus {
  id: ToolId
  phase: 'absent' | 'installed' | 'installing' | 'error'
  version: string
  bytes: number
  installedBytes: number
  received: number
  message: string
}
export const optionalMenuTools: Record<string, ToolId | undefined> = {
  volunteer_work: 'ocr', excel_processor: 'pdf', pdf_extractor: 'pdf', file_parser: 'pdf', student_identity_audit: 'pdf',
}
export function toolSize(bytes: number) { return (bytes / 1_000_000).toFixed(1) + ' MB' }
