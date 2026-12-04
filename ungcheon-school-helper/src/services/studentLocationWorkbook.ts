import * as XLSX from 'xlsx-js-style'
import { binaryToNumberArray } from '../utils/binaryBytes'
import type { StudentLocationInputRow, StudentSpecificLocationRow } from './studentLocationQuery'

const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()
export function parseStudentLocationInputWorkbook(data: ArrayBuffer | Uint8Array): StudentLocationInputRow[] {
  const workbook = XLSX.read(data, { type: 'array', cellDates: false })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  if (!sheet) throw new Error('Excel 첫 시트를 찾을 수 없습니다.')
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false })
  const parsed = rows.map((row, index) => {
    const studentId = clean(row['학번'] ?? row['학생 학번'] ?? row['번호'])
    const name = clean(row['이름'] ?? row['성명'] ?? row['학생 이름'])
    return { rowNumber: index + 2, studentId, name }
  }).filter(row => row.studentId || row.name)
  if (!parsed.length) throw new Error('학번 또는 이름이 입력된 행을 찾지 못했습니다. 머리글은 ‘학번’, ‘이름’을 사용해 주세요.')
  if (parsed.length > 1000) throw new Error('한 번에 조회할 수 있는 학생은 1,000명까지입니다.')
  return parsed
}

function setColumnWidths(sheet: XLSX.WorkSheet, widths: number[]) {
  sheet['!cols'] = widths.map(wch => ({ wch }))
  sheet['!autofilter'] = sheet['!ref'] ? { ref: sheet['!ref'] } : undefined
  ;(sheet as XLSX.WorkSheet & { '!freeze'?: unknown })['!freeze'] = { xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft', state: 'frozen' }
}

const thinBorder = {
  top: { style: 'thin', color: { rgb: 'CBD5E1' } },
  bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
  left: { style: 'thin', color: { rgb: 'CBD5E1' } },
  right: { style: 'thin', color: { rgb: 'CBD5E1' } },
}

function styleRange(sheet: XLSX.WorkSheet, rangeRef: string, style: Record<string, unknown>) {
  const range = XLSX.utils.decode_range(rangeRef)
  for (let row = range.s.r; row <= range.e.r; row += 1) for (let column = range.s.c; column <= range.e.c; column += 1) {
    const address = XLSX.utils.encode_cell({ r: row, c: column })
    const cell = sheet[address]
    if (cell) cell.s = style
  }
}

function workbookBytes(workbook: XLSX.WorkBook) {
  return binaryToNumberArray(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }))
}

export function buildStudentLocationTemplateWorkbookBytes(): number[] {
  const workbook = XLSX.utils.book_new()
  const input = XLSX.utils.aoa_to_sheet([
    ['학번', '이름'],
    ['2201', ''],
    ['', '홍길동'],
  ])
  setColumnWidths(input, [16, 18])
  styleRange(input, 'A1:B1', { fill: { fgColor: { rgb: '0F766E' } }, font: { bold: true, color: { rgb: 'FFFFFF' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: thinBorder })
  styleRange(input, 'A2:B3', { fill: { fgColor: { rgb: 'F8FAFC' } }, font: { color: { rgb: '0F172A' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: thinBorder })
  input['!rows'] = [{ hpt: 26 }, { hpt: 23 }, { hpt: 23 }]
  XLSX.utils.book_append_sheet(workbook, input, '학생입력')
  const guide = XLSX.utils.aoa_to_sheet([
    ['학생 특정 시간 위치찾기 입력 안내'],
    ['학번과 이름 중 하나만 입력해도 됩니다.'],
    ['학번은 4자리 또는 기존 5자리 모두 입력할 수 있으며 프로그램에서 4자리로 정리합니다.'],
    ['이름만 입력하면 동명이인을 모두 출력합니다.'],
    ['학번과 이름이 서로 다르면 어느 한쪽을 자동 선택하지 않고 각각 확인할 수 있게 표시합니다.'],
    ['이 파일과 조회 결과는 현재 PC에서만 처리되며 학교 공유 서버나 구글시트로 전송되지 않습니다.'],
  ])
  setColumnWidths(guide, [96])
  styleRange(guide, 'A1:A1', { fill: { fgColor: { rgb: 'DBEAFE' } }, font: { bold: true, color: { rgb: '1E3A8A' }, sz: 14 }, alignment: { vertical: 'center' }, border: thinBorder })
  styleRange(guide, 'A2:A6', { fill: { fgColor: { rgb: 'F8FAFC' } }, font: { color: { rgb: '0F172A' } }, alignment: { vertical: 'center', wrapText: true }, border: thinBorder })
  guide['!rows'] = [{ hpt: 30 }, ...Array.from({ length: 5 }, () => ({ hpt: 28 }))]
  XLSX.utils.book_append_sheet(workbook, guide, '사용안내')
  return workbookBytes(workbook)
}

export function buildStudentLocationResultWorkbookBytes(rows: StudentSpecificLocationRow[], date: string, periods: number[]): number[] {
  const workbook = XLSX.utils.book_new()
  const headers = ['입력 행', '입력 학번', '입력 이름', '확인된 학번', '확인된 이름', '학년·반', '날짜', '요일·교시', '수업', '강의실/현재 위치', '담당 교사', '적용 시간표 근거', '검증 상태', '시간표 상태', '확인 메시지']
  const data = rows.map(row => [row.inputRowNumber, row.inputStudentId, row.inputName, row.confirmedStudentId, row.confirmedName, row.classLabel, row.date, `${row.day || '-'} ${row.period}교시`, row.subject, row.classroom, row.teacher, row.source, row.validationLabel, row.scheduleLabel, row.message])
  const result = XLSX.utils.aoa_to_sheet([headers, ...data])
  setColumnWidths(result, [8, 13, 12, 13, 12, 10, 13, 12, 20, 20, 16, 24, 17, 20, 52])
  styleRange(result, `A1:O1`, { fill: { fgColor: { rgb: '1E3A8A' } }, font: { bold: true, color: { rgb: 'FFFFFF' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true }, border: thinBorder })
  rows.forEach((row, index) => {
    const excelRow = index + 2
    const fill = row.scheduleState === 'changed' ? 'DCFCE7' : row.scheduleState === 'review' || row.validation !== 'normal' ? 'FFEDD5' : index % 2 ? 'F8FAFC' : 'FFFFFF'
    styleRange(result, `A${excelRow}:O${excelRow}`, { fill: { fgColor: { rgb: fill } }, font: { color: { rgb: '0F172A' } }, alignment: { vertical: 'top', wrapText: true }, border: thinBorder })
  })
  result['!rows'] = [{ hpt: 34 }, ...rows.map(() => ({ hpt: 42 }))]
  ;(result as XLSX.WorkSheet & { '!pageSetup'?: unknown })['!pageSetup'] = { orientation: 'landscape', fitToWidth: 1, fitToHeight: 0, paperSize: 9 }
  ;(result as XLSX.WorkSheet & { '!margins'?: unknown })['!margins'] = { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
  XLSX.utils.book_append_sheet(workbook, result, '조회결과')
  const info = XLSX.utils.aoa_to_sheet([
    ['학생 특정 시간 위치찾기 조회 정보'],
    ['조회 날짜', date],
    ['조회 교시', periods.map(period => `${period}교시`).join(', ')],
    ['생성 시각', new Date().toLocaleString('ko-KR')],
    ['개인정보 처리', '업로드 명단과 조회 결과는 현재 PC에서만 처리되며 학교 공유 서버·구글시트로 전송되지 않습니다.'],
    ['확인 안내', '변경 시간표 적용 또는 확인 필요 행은 당김수업·수업 교체 등 원자료를 함께 확인해 주세요.'],
  ])
  setColumnWidths(info, [20, 100])
  styleRange(info, 'A1:B1', { fill: { fgColor: { rgb: '0F766E' } }, font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 14 }, alignment: { vertical: 'center' }, border: thinBorder })
  styleRange(info, 'A2:B6', { fill: { fgColor: { rgb: 'F8FAFC' } }, font: { color: { rgb: '0F172A' } }, alignment: { vertical: 'top', wrapText: true }, border: thinBorder })
  info['!rows'] = [{ hpt: 30 }, ...Array.from({ length: 5 }, () => ({ hpt: 30 }))]
  XLSX.utils.book_append_sheet(workbook, info, '조회정보')
  return workbookBytes(workbook)
}
