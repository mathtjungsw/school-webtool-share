import { DEFAULT_VISIBILITY, buildMobileTimelineRows, collectEvents, lessonFocus, newEventFingerprints, rangeForToday, schoolClock, timetableForDate } from './domain'
import type { DailyTimetableOverride, DashboardPayload, TeacherTimetable, TimetableChange } from './types'
import { describe, expect, it } from 'vitest'

const teacher: TeacherTimetable = { name: '홍길동', label: '홍길동', load: '', slots: Array.from({ length: 35 }, (_, index) => ({ value: index === 0 ? '101\n국어' : '', locked: false })) }

describe('모바일 일정 도메인', () => {
  it('11월 18일부터 3학년 오후 기본·대강수업을 비우고 오전과 다른 학년은 유지한다', () => {
    const source = { ...teacher, slots: Array.from({ length: 35 }, (_, i) => ({ value: i % 7 === 5 ? '201\n수학' : '301\n국어', locked: false })) }
    const change: TimetableChange = { id:'afternoon', kind:'substitution', status:'approved', requesterName:'원교사', targetTeacherName:'홍길동', requesterAppliedAt:'', originalSlotIndex:4, replacementSlotIndex:4, originalDate:'2026-11-23', replacementDate:'2026-11-23', originalTeacher:'원교사', replacementTeacher:'홍길동', originalClass:'3-1', replacementClass:'', originalSubject:'대강', replacementSubject:'' }
    const result = timetableForDate(source, '2026-11-23', [change], '홍길동')
    expect(result.slice(0, 4).every(lesson => lesson.value)).toBe(true)
    expect(result.slice(4).map(lesson => lesson.value)).toEqual(['', '201\n수학', ''])
    expect(timetableForDate(source, '2026-11-17', [], '홍길동')[4].value).toBe('301\n국어')
    expect(source.slots[4].value).toBe('301\n국어')
  })
  it.each([
    ['2026-08-11', 0], ['2026-10-13', 4], ['2026-11-09', 4], ['2026-11-17', 4],
    ['2026-10-14', 2],
  ])('%s는 PC와 같은 운영 요일의 시간표를 사용한다', (date, day) => {
    const source = { ...teacher, slots: Array.from({ length: 35 }, (_, index) => ({ value: `요일${Math.floor(index / 7)} 교시${index % 7 + 1}`, locked: false })) }
    expect(timetableForDate(source, date, [], source.name).map(lesson => lesson.value))
      .toEqual(Array.from({ length: 7 }, (_, index) => `요일${day} 교시${index + 1}`))
  })

  it('일일 예외의 원본 날짜도 실제 운영 요일로 조회하고 주말은 비운다', () => {
    const source = { ...teacher, slots: Array.from({ length: 35 }, (_, index) => ({ value: `기존${index + 1}`, locked: false })) }
    const copy: DailyTimetableOverride = { id:'special-copy', date:'2026-10-14', targetGrade:'', targetClass:'', targetPeriod:1, action:'copy', sourceDate:'2026-10-13', sourcePeriod:2, note:'', active:true, createdBy:'관리자', createdAt:'', updatedAt:'' }
    expect(timetableForDate(source, copy.date, [], source.name, [copy])[0].value).toBe('기존30')
    expect(timetableForDate(source, '2026-10-17', [], source.name)).toEqual([])
  })

  it('이번 주와 다음 주를 월요일부터 7일씩 만든다', () => {
    const result = rangeForToday(new Date('2026-08-20T12:00:00+09:00'))
    expect(result.thisWeek).toEqual(['2026-08-17','2026-08-18','2026-08-19','2026-08-20','2026-08-21','2026-08-22','2026-08-23'])
    expect(result.nextWeek[0]).toBe('2026-08-24')
  })

  it('기기 시간대와 무관하게 한국 날짜와 시간을 계산한다', () => {
    expect(schoolClock(new Date('2026-08-30T15:05:30Z'))).toEqual({ date: '2026-08-31', minutes: 5, seconds: 30 })
  })

  it('NEIS 없이 모든 지원 일정 종류를 기본 표시한다', () => {
    expect(Object.keys(DEFAULT_VISIBILITY)).not.toContain('neis')
    expect(Object.values(DEFAULT_VISIBILITY).every(Boolean)).toBe(true)
  })

  it('승인된 대강을 원교사와 대강교사 시간표에 반영한다', () => {
    const change: TimetableChange = { id:'1', kind:'substitution', status:'approved', requesterName:'홍길동', targetTeacherName:'김교사', requesterAppliedAt:'', originalSlotIndex:0, replacementSlotIndex:0, originalDate:'2026-08-17', replacementDate:'2026-08-17', originalTeacher:'홍길동', replacementTeacher:'김교사', originalClass:'1-1', replacementClass:'', originalSubject:'국어', replacementSubject:'' }
    expect(timetableForDate(teacher, '2026-08-17', [change], '홍길동')[0]).toMatchObject({ value:'', changed:true, note:'대강 · 김교사' })
    expect(timetableForDate({ ...teacher, name:'김교사' }, '2026-08-17', [change], '김교사')[0]).toMatchObject({ value:'1-1\n국어', changed:true, note:'대강 수업' })
    expect(timetableForDate(teacher,'2026-08-17',[{...change,status:'cancelled',requesterAppliedAt:'2026-08-15'}],'홍길동')[0].value).toBe('101\n국어')
  })

  it('당긴 수업은 원래 교시에서 빼고 이동한 날짜에만 표시한다', () => {
    const moved = { ...teacher, pulledLessons:[{id:'move',date:'2026-12-11',period:2,classLabel:'1-1',subject:'국어',teacherName:teacher.name,
      originalTeacherName:'',substituteTeacherName:'',originalSlot:'월1',originalDate:'2026-12-14',note:'',sourceRow:1}] }
    expect(timetableForDate(moved,'2026-12-14',[],teacher.name)[0]).toMatchObject({value:'',note:'당김 이동'})
    expect(timetableForDate(moved,'2026-12-11',[],teacher.name)[1].value).toBe('1-1\n국어')
  })

  it('로그인한 교사의 위원회와 승인된 수업 변경만 모은다', () => {
    const data: DashboardPayload = { timetable:null, committees:{ events:[{ id:'c1', committeeName:'교육과정위원회', title:'회의', date:'2026-08-20', startTime:'15:30', endTime:'16:00', location:'회의실', memberNames:['홍길동'] },{ id:'c2', committeeName:'다른 위원회', title:'비공개', date:'2026-08-20', startTime:'', endTime:'', location:'', memberNames:['김교사'] }] }, changes:[], bundle:null, cachedAt:'' }
    const events = collectEvents(data, '홍길동')
    expect(events.map(event => event.title)).toContain('회의')
    expect(events.map(event => event.title)).not.toContain('비공개')
  })

  it('수업 중·쉬는 시간·8교시의 지금과 다음 수업을 구분한다', () => {
    const lessons = Array.from({ length: 8 }, (_, index) => ({ period: index + 1, value: index === 0 ? '101\n국어' : index === 4 ? '205\n수학' : index === 7 ? '307\n정보' : '' }))
    expect(lessonFocus(lessons, 8 * 60 + 40)).toMatchObject({ state: 'during', currentPeriod: 1, nextPeriod: 5 })
    expect(lessonFocus(lessons, 9 * 60 + 31)).toMatchObject({ state: 'between', nextPeriod: 5 })
    expect(lessonFocus(lessons, 16 * 60 + 40)).toMatchObject({ state: 'during', currentPeriod: 8 })
    expect(lessonFocus(lessons, 17 * 60 + 30)).toMatchObject({ state: 'after' })
  })

  it('7교시는 15시 40분부터 16시 30분까지로 계산한다', () => {
    const lessons = Array.from({ length: 7 }, (_, index) => ({ period: index + 1, value: index === 6 ? '301\n물리' : '' }))
    expect(lessonFocus(lessons, 15 * 60 + 39)).toMatchObject({ state: 'between', nextPeriod: 7, minutesUntil: 1 })
    expect(lessonFocus(lessons, 15 * 60 + 40)).toMatchObject({ state: 'during', currentPeriod: 7 })
    expect(lessonFocus(lessons, 16 * 60 + 30)).toMatchObject({ state: 'after' })
  })

  it('공유 일일 예외로 9월 11일 수요일 7교시와 9월 23일 교시 이동을 반영한다', () => {
    const slots = Array.from({ length: 35 }, (_, index) => ({ value: `기존${index + 1}`, locked: false }))
    slots[2 * 7 + 6].value = '201\n수학'
    const source: TeacherTimetable = { name: '홍길동', label: '홍길동', load: '', slots }
    const base = { id:'', targetClass:'', note:'', active:true, createdBy:'관리자', createdAt:'2026-09-01', updatedAt:'2026-09-01' }
    const overrides: DailyTimetableOverride[] = [
      { ...base, id:'g2', date:'2026-09-11', targetGrade:'2', targetPeriod:7, action:'copy', sourceDate:'2026-09-23', sourcePeriod:7 },
      ...[1,2,3,4,5].map(period => ({ ...base, id:`shift-${period}`, date:'2026-09-23', targetGrade:'', targetPeriod:period, action:'copy' as const, sourceDate:'2026-09-23', sourcePeriod:period + 1 })),
      { ...base, id:'clear-6', date:'2026-09-23', targetGrade:'', targetPeriod:6, action:'clear', sourceDate:'', sourcePeriod:0 },
      { ...base, id:'clear-7', date:'2026-09-23', targetGrade:'', targetPeriod:7, action:'clear', sourceDate:'', sourcePeriod:0 },
    ]
    expect(timetableForDate(source, '2026-09-11', [], '홍길동', overrides)[6].value).toBe('201\n수학')
    const shifted = timetableForDate(source, '2026-09-23', [], '홍길동', overrides)
    expect(shifted.slice(0, 5).map(item => item.value)).toEqual(['기존16','기존17','기존18','기존19','기존20'])
    expect(shifted[5].value).toBe('')
    expect(shifted[6].value).toBe('')
  })

  it('3학년 9월 23일 7교시 당김수업을 9월 11일 7교시로 이동한다', () => {
    const teacher: TeacherTimetable = { name:'가상교사', label:'가상교사', load:'', pulledLessons:[{id:'test',date:'2026-09-23',period:7,classLabel:'3-1',subject:'시험과목',teacherName:'가상교사',originalTeacherName:'',substituteTeacherName:'',originalSlot:'',originalDate:'',note:'',sourceRow:1}], slots:Array.from({ length:35 }, () => ({ value:'', locked:false })) }
    const move: DailyTimetableOverride = { id:'move', date:'2026-09-11', targetGrade:'3', targetClass:'', targetPeriod:7, action:'move_pulled', sourceDate:'2026-09-23', sourcePeriod:7, note:'당김수업 이동', active:true, createdBy:'관리자', createdAt:'2026-09-01', updatedAt:'2026-09-01' }
    expect(timetableForDate(teacher, '2026-09-11', [], '가상교사', [move])[6]).toMatchObject({ value:'3-1\n시험과목', changed:true, note:'당김수업' })
    expect(timetableForDate(teacher, '2026-09-23', [], '가상교사', [move])[6].value).toBe('')
  })

  it('8교시 당김수업과 같은 시간의 일정을 마지막 수업 행에 표시한다', () => {
    const lessons = Array.from({ length: 8 }, (_, index) => ({ period: index + 1, value: index === 7 ? '2-1\n시험과목' : '' }))
    const event = { id:'test-8', date:'2026-09-03', title:'검증 일정', label:'주간계획', source:'weekly' as const, startTime:'16:45' }
    const rows = buildMobileTimelineRows(lessons, [event])
    expect(rows.find(row => row.id === 'period-8')).toMatchObject({ start:'16:40', end:'17:30', lesson:lessons[7], events:[event] })
    expect(rows.some(row => row.kind === 'after')).toBe(false)
    expect(buildMobileTimelineRows(lessons.slice(0, 7), [event]).at(-1)?.kind).toBe('after')
  })

  it('시간 지정 일정은 교시 오른쪽에 놓고 수업 변경은 중복하지 않는다', () => {
    const lessons = Array.from({ length: 7 }, (_, index) => ({ period: index + 1, value: index === 6 ? '301\n물리' : '' }))
    const rows = buildMobileTimelineRows(lessons, [
      { id:'c1', date:'2026-09-03', title:'위원회', source:'committee', label:'교육과정위원회', time:'15:50', startTime:'15:50', endTime:'16:10' },
      { id:'p1', date:'2026-09-03', title:'단일 일정', source:'weekly', label:'교무부', time:'15:45' },
      { id:'x1', date:'2026-09-03', title:'수업 교환', source:'timetableChange', label:'승인' },
    ])
    const seventh = rows.find(row => row.id === 'period-7')!
    expect(seventh.start).toBe('15:40')
    expect(seventh.end).toBe('16:30')
    expect(seventh.events.map(event => event.title)).toEqual(['위원회', '단일 일정'])
  })

  it('창체 제목의 적용 학년 숫자를 교시로 오인하지 않는다', () => {
    const lessons = Array.from({ length: 7 }, (_, index) => ({ period: index + 1, value: '' }))
    const rows = buildMobileTimelineRows(lessons, [
      { id:'a5', date:'2026-09-10', title:'동아리활동(5교시, 1·2·3학년)', source:'creative', label:'창체' },
      { id:'a6', date:'2026-09-10', title:'동아리활동(6교시, 1·3학년)', source:'creative', label:'창체' },
      { id:'a7', date:'2026-09-10', title:'학급특색활동(7교시, 1·2학년, 부담임)', source:'creative', label:'창체' },
    ])
    expect(rows.find(row => row.id === 'period-1')?.events).toEqual([])
    expect(rows.find(row => row.id === 'period-5')?.events.map(event => event.id)).toEqual(['a5'])
    expect(rows.find(row => row.id === 'period-6')?.events.map(event => event.id)).toEqual(['a6'])
    expect(rows.find(row => row.id === 'period-7')?.events.map(event => event.id)).toEqual(['a7'])
    expect(rows.filter(row => row.kind === 'break' || row.kind === 'lunch').every(row => row.events.length === 0)).toBe(true)
  })

  it('명시적 창체 교시와 엄격한 구형 제목 범위를 해당 교시에만 배치한다', () => {
    const lessons = Array.from({ length: 7 }, (_, index) => ({ period: index + 1, value: '' }))
    const rows = buildMobileTimelineRows(lessons, [
      { id:'explicit', date:'2026-09-10', title:'동아리활동(5교시, 1·2·3학년)', source:'creative', label:'창체', periodStart: 6, periodEnd: 6 },
      { id:'legacy', date:'2026-09-10', title:'자율활동(5~6교시, 1·2학년)', source:'creative', label:'창체' },
      { id:'all-day', date:'2026-09-10', title:'학년별 창체 안내(1·2·3학년)', source:'creative', label:'창체' },
    ])
    expect(rows.find(row => row.id === 'period-5')?.events.map(event => event.id)).toEqual(['legacy'])
    expect(rows.find(row => row.id === 'period-6')?.events.map(event => event.id)).toEqual(['explicit', 'legacy'])
    expect(rows.find(row => row.id === 'period-7')?.events).toEqual([])
    expect(rows.flatMap(row => row.events).some(event => event.id === 'all-day')).toBe(false)
    expect(rows.filter(row => row.kind === 'break' || row.kind === 'lunch').every(row => row.events.length === 0)).toBe(true)
  })

  it('수업 없는 날에는 가짜 공강 7칸 없이 실제 시간 일정만 표시한다', () => {
    const rows = buildMobileTimelineRows([], [
      { id:'holiday-event', date:'2026-09-07', title:'연수', source:'weekly', label:'교무부', startTime:'14:00', endTime:'15:00' },
      { id:'all-day', date:'2026-09-07', title:'재량휴업일', source:'schoolEvent', label:'학사일정' },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ label:'시간 일정', start:'14:00', end:'15:00' })
    expect(rows.some(row => row.kind === 'period')).toBe(false)
  })

  it('일정 정렬 변경은 NEW가 아니고 내용 변경만 NEW로 판정한다', () => {
    const previous: DashboardPayload = { timetable:null, committees:{ events:[] }, changes:[], bundle:{ teacherTimetable:null, committeeEvents:[], timetableChanges:[], todayMeals:[], fetchedAt:'2026-08-30T00:00:00Z', events:[{ date:'2026-08-31', title:'교직원 회의', source:'weekly', label:'교무부' },{ date:'2026-09-01', title:'창체', source:'creative', label:'창체' }] }, cachedAt:'2026-08-30T00:00:00Z' }
    const reordered: DashboardPayload = { ...previous, bundle:{ ...previous.bundle!, events:[...previous.bundle!.events].reverse() } }
    const changed: DashboardPayload = { ...previous, bundle:{ ...previous.bundle!, events:[{ ...previous.bundle!.events[0], title:'교직원 전체 회의' }, previous.bundle!.events[1]] } }
    expect(newEventFingerprints(previous, reordered, '홍길동', '2026-08-30')).toEqual([])
    expect(newEventFingerprints(previous, changed, '홍길동', '2026-08-30')).toHaveLength(1)
  })
})
