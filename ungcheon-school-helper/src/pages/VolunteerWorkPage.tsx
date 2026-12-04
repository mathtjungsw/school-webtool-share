import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle, CheckCircle2, Download, FileCheck2, FilePlus2, FolderOpen,
  HardDrive, HeartHandshake, Plus, Printer, RefreshCw, ShieldCheck, Trash2, Upload, XCircle,
} from 'lucide-react'
import clsx from 'clsx'
import CoordinatorVolunteerModal from '../components/CoordinatorVolunteerModal'
import { VirtualizedTable, type VirtualizedTableColumn } from '../components/virtualization'
import { useAppStore } from '../stores/appStore'
import { getSharedStudentRoster } from '../services/schoolHub'
import type { SharedStudentRoster } from '../services/rosterAttendance'
import {
  buildVolunteerRosterTemplate, compareVolunteerRosterSources, createVolunteerRow, emptyClassVolunteerDraft, emptyVolunteerDraft,
  parseNeisVolunteerWorkbook, parseRosterPaste, parseRosterWorkbook, validateClassIssuanceDraft, validateIssuanceDraft, volunteerStudentId,
  type ClassVolunteerCertificateDraft, type StoredVolunteerHwp, type StoredVolunteerNeisDataset, type VolunteerCertificateDraft,
  type ParsedVolunteerForm, type ParsedVolunteerParticipant, type VolunteerRosterComparisonResult, type VolunteerRosterComparisonRow, type VolunteerStudentRow,
} from '../services/volunteerWork'

const DRAFT_KEY = 'ungcheon.volunteer.certificateDraft.v1'
const CLASS_DRAFT_KEY = 'ungcheon.volunteer.classCertificateDraft.v1'
const NEIS_DATASETS_KEY = 'ungcheon.volunteer.neisDatasets.v1'
const MANUAL_DECISIONS_KEY = 'ungcheon.volunteer.manualDecisions.v1'
type ManualDecision = 'confirmed' | 'deleted'

export default function VolunteerWorkPage() {
  const [tab, setTab] = useState<'issue-class' | 'issue-department' | 'verify'>('issue-class')
  return (
    <div className="volunteer-work-page min-h-full p-6 lg:p-8 text-slate-900 dark:text-slate-100">
      <div className="mx-auto max-w-[1500px] space-y-5">
        <header>
          <h1 className="page-title flex items-center gap-2"><HeartHandshake className="text-emerald-600" />봉사활동 업무</h1>
          <p className="page-subtitle">봉사활동 확인서 발급과 나이스 자료 검증을 한곳에서 처리합니다.</p>
        </header>
        <LocalOnlyNotice />
        <div className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm md:grid-cols-3 dark:border-slate-700 dark:bg-slate-900">
          <TabButton active={tab === 'issue-class'} onClick={() => setTab('issue-class')} icon={<FilePlus2 size={17} />} label="봉사활동 확인서(반별) 발급" />
          <TabButton active={tab === 'issue-department'} onClick={() => setTab('issue-department')} icon={<FilePlus2 size={17} />} label="봉사활동 확인서(부서별) 발급" />
          <TabButton active={tab === 'verify'} onClick={() => setTab('verify')} icon={<FileCheck2 size={17} />} label="봉사활동 확인서 검증(봉사활동담당자)" />
        </div>
        {tab === 'issue-class' ? <ClassIssuanceTabV2 /> : tab === 'issue-department' ? <IssuanceTab /> : <VerificationTab />}
      </div>
    </div>
  )
}

function ClassIssuanceTabV2() {
  const teacherName = useAppStore(state => state.config.teacherName)
  const [draft, setDraft] = useState<ClassVolunteerCertificateDraft>(() => {
    const defaults = emptyClassVolunteerDraft(teacherName)
    try {
      const saved = JSON.parse(localStorage.getItem(CLASS_DRAFT_KEY) || '{}') as Partial<ClassVolunteerCertificateDraft>
      const savedStudents = Array.isArray(saved.students)
        ? saved.students.map(student => ({ ...student, studentId: volunteerStudentId(student.studentId) }))
        : []
      const firstId = savedStudents[0]?.studentId || ''
      return {
        ...defaults,
        ...saved,
        activityName: saved.activityName?.trim() || defaults.activityName,
        activityContent: saved.activityContent?.trim() || defaults.activityContent,
        institution: saved.institution?.trim() || defaults.institution,
        location: saved.location?.trim() || defaults.location,
        grade: saved.grade || firstId.slice(0, 1),
        className: saved.className || firstId.slice(1, 2),
        periodLabel: saved.periodLabel?.trim() || defaults.periodLabel,
        certificateDate: saved.certificateDate || defaults.certificateDate,
        confirmTeacher: teacherName || saved.confirmTeacher || '',
        students: savedStudents,
      }
    } catch { return defaults }
  })
  const [roster, setRoster] = useState<SharedStudentRoster | null>(null)
  const [bulkHours, setBulkHours] = useState('2')
  const [loadingRoster, setLoadingRoster] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const errors = useMemo(() => validateClassIssuanceDraft(draft), [draft])
  const selectedClass = draft.grade && draft.className ? `${draft.grade}-${draft.className}` : ''
  const classOptions = useMemo(() => roster
    ? [...new Set(roster.students.map(student => `${student.grade}-${student.className}`))]
      .sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }))
    : [], [roster])

  useEffect(() => { localStorage.setItem(CLASS_DRAFT_KEY, JSON.stringify(draft)) }, [draft])
  useEffect(() => { void loadClassRoster() }, [])
  useEffect(() => {
    if (teacherName && draft.confirmTeacher !== teacherName) setDraft(current => ({ ...current, confirmTeacher: teacherName }))
  }, [teacherName])

  const update = <K extends keyof ClassVolunteerCertificateDraft>(key: K, value: ClassVolunteerCertificateDraft[K]) => {
    setDraft(current => ({ ...current, [key]: value }))
  }
  const updateStudent = (id: string, patch: Partial<VolunteerStudentRow>) => {
    setDraft(current => ({ ...current, students: current.students.map(row => row.id === id ? { ...row, ...patch } : row) }))
  }

  async function loadClassRoster(force = false) {
    setLoadingRoster(true)
    try {
      const next = await getSharedStudentRoster(force)
      setRoster(next)
      if (!next?.students.length) setMessage('공유 학생 명렬을 불러오지 못했습니다. 관리자에게 학생 명렬 등록 상태를 확인해 달라고 요청하세요.')
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setLoadingRoster(false) }
  }

  const chooseClass = (classLabel: string) => {
    if (!roster || !classLabel) {
      setDraft(current => ({ ...current, grade: '', className: '', students: [] }))
      return
    }
    const [grade, className] = classLabel.split('-')
    const students = roster.students
      .filter(student => student.grade === grade && student.className === className)
      .sort((a, b) => Number(a.number) - Number(b.number) || a.studentId.localeCompare(b.studentId, 'ko'))
      .map(student => createVolunteerRow({
        studentId: volunteerStudentId(student.studentId), name: student.name, hours: bulkHours, remarks: '',
      }))
    setDraft(current => ({ ...current, grade, className, students }))
    setMessage(`${grade}학년 ${className}반 ${students.length}명의 명렬을 불러왔습니다.`)
  }

  const applyBulkHours = () => {
    const value = bulkHours.trim()
    if (!value) { setMessage('일괄 입력할 인정시간을 입력해 주세요.'); return }
    setDraft(current => ({ ...current, students: current.students.map(student => ({ ...student, hours: value, remarks: '' })) }))
    setMessage(`전체 학생의 인정시간을 '${value}'(으)로 입력했습니다. 결석·지각·조퇴 학생은 해당 행에서 바꿀 수 있습니다.`)
  }

  const safeFileName = () => {
    const activity = draft.activityContent.replace(/[\\/:*?"<>|]/g, '_') || '봉사활동'
    return `${draft.grade}학년_${draft.className}반_단체봉사활동확인서_${activity}_${draft.startDate}`
  }

  const saveDocument = async (kind: 'hwpx' | 'pdf') => {
    if (errors.length) { setMessage(errors[0]); return }
    setBusy(true)
    try {
      const bytes = kind === 'hwpx'
        ? await window.electron.buildClassVolunteerHwpx(draft)
        : await window.electron.buildClassVolunteerPdf(draft)
      const saved = await window.electron.saveFileDialog(`${safeFileName()}.${kind}`, bytes)
      setMessage(saved
        ? `${kind.toUpperCase()} 확인서를 저장했습니다.${kind === 'hwpx' ? ' 제공된 원본 HWPX의 표·테두리·글꼴·배치를 유지하고 입력 셀만 교체했습니다.' : ''}`
        : '저장을 취소했습니다.')
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const printDocument = async () => {
    if (errors.length) { setMessage(errors[0]); return }
    setBusy(true)
    try {
      const printed = await window.electron.printClassVolunteer(draft)
      setMessage(printed ? '인쇄 작업을 프린터로 보냈습니다.' : '인쇄를 취소했거나 프린터에서 처리하지 못했습니다.')
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const exceptions = draft.students.filter(student => !Number.isFinite(Number(student.hours)) || Number(student.hours) <= 0).length

  return <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
    <section className="space-y-5">
      <Panel title="1. 학급 명렬 불러오기" subtitle="교직원용 공유 명렬에서 선택한 반의 학생을 번호순으로 자동 입력합니다. 원본 명렬은 수정하지 않습니다.">
        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
          <Field label="학급 선택 *"><select value={selectedClass} onChange={event => chooseClass(event.target.value)}><option value="">학급을 선택하세요</option>{classOptions.map(value => <option key={value} value={value}>{value}반</option>)}</select></Field>
          <button type="button" onClick={() => void loadClassRoster(true)} disabled={loadingRoster} className="self-end rounded-xl border border-slate-300 px-4 py-3 text-sm font-black dark:border-slate-600"><RefreshCw size={15} className={clsx('mr-1 inline', loadingRoster && 'animate-spin')} />명렬 새로고침</button>
        </div>
        <p className="mt-3 rounded-xl bg-blue-50 p-3 text-sm font-bold text-blue-950 dark:bg-blue-950/50 dark:text-blue-100">인적 사항은 선택한 학년·반, 총원, 실제 인정시간이 입력된 참여 인원을 기준으로 자동 작성됩니다.</p>
      </Panel>

      <Panel title="2. 봉사활동 정보 입력" subtitle="제공해주신 반별 HWPX 양식의 항목 순서대로 입력합니다.">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Field label="봉사활동 날짜 *"><input type="date" value={draft.startDate} onChange={event => { update('startDate', event.target.value); update('endDate', event.target.value) }} /></Field>
          <Field label="교시·시간 표시 *"><input value={draft.periodLabel} onChange={event => update('periodLabel', event.target.value)} placeholder="예: 5, 6교시" /></Field>
          <Field label="봉사 영역 *"><select value={draft.area} onChange={event => update('area', event.target.value as ClassVolunteerCertificateDraft['area'])}><option value="neighbor">이웃돕기활동</option><option value="environment">환경보호활동</option><option value="campaign">캠페인활동</option></select></Field>
          <Field label="활동 기관 *"><input value={draft.institution} onChange={event => update('institution', event.target.value)} /></Field>
          <Field label="활동 장소 *"><input list="class-volunteer-location-options" value={draft.location} onChange={event => update('location', event.target.value)} /><datalist id="class-volunteer-location-options"><option value="학교 내" /><option value="지역사회" /></datalist></Field>
          <Field label="확인서 하단 날짜 *"><input type="date" value={draft.certificateDate} onChange={event => update('certificateDate', event.target.value)} /></Field>
          <Field label="활동 내용 *" wide><input value={draft.activityContent} onChange={event => { update('activityContent', event.target.value); update('activityName', event.target.value) }} /></Field>
          <Field label="확인자(환경설정 사용자 이름)"><input value={draft.confirmTeacher} readOnly className="bg-slate-100 dark:bg-slate-800" /></Field>
        </div>
      </Panel>

      <Panel title="3. 인정시간 입력" subtitle="먼저 전체 학생에게 같은 인정시간을 넣고, 결석·지각·조퇴 학생만 각 행에서 문구로 바꾸세요.">
        <div className="mb-3 grid gap-3 md:grid-cols-[220px_auto_1fr]">
          <Field label="전체 인정시간"><input list="class-volunteer-hour-options" value={bulkHours} onChange={event => setBulkHours(event.target.value)} placeholder="예: 2 또는 결석" /><datalist id="class-volunteer-hour-options"><option value="1" /><option value="2" /><option value="결석" /><option value="지각" /><option value="조퇴" /><option value="결과" /></datalist></Field>
          <button type="button" onClick={applyBulkHours} disabled={!draft.students.length} className="self-end rounded-xl bg-emerald-700 px-4 py-3 text-sm font-black text-white disabled:opacity-50">전체 학생에게 입력</button>
          <p className="self-end pb-3 text-sm font-bold text-slate-700 dark:text-slate-200">숫자는 출력할 때 ‘시간’이 붙고, 결석·지각·조퇴 등의 문구는 그대로 들어갑니다.</p>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700"><table className="w-full min-w-[620px] text-sm"><thead className="bg-slate-100 dark:bg-slate-800"><tr><th className="w-16 p-2">번호</th><th className="w-24 p-2">학번</th><th className="p-2">이름</th><th className="w-56 p-2">인정시간 또는 사유</th></tr></thead><tbody>{draft.students.map((student, index) => <tr key={student.id} className="border-t border-slate-200 dark:border-slate-700"><td className="p-2 text-center font-bold">{index + 1}</td><td className="p-2 text-center font-black">{student.studentId}</td><td className="p-2 font-bold">{student.name}</td><td className="p-2"><input list="class-volunteer-hour-options" value={student.hours} onChange={event => updateStudent(student.id, { hours: event.target.value, remarks: Number(event.target.value) > 0 ? '' : event.target.value })} placeholder="예: 2, 결석, 지각" /></td></tr>)}</tbody></table>{!draft.students.length && <p className="p-8 text-center text-sm font-bold text-slate-600 dark:text-slate-300">학급을 선택하면 반 전체 명렬이 표시됩니다.</p>}</div>
      </Panel>
    </section>

    <aside className="space-y-5"><Panel title="4. 확인하고 발급" subtitle="HWPX는 첨부 원본 양식을 그대로 사용하며 입력값이 들어갈 셀만 바꿉니다."><div className="grid grid-cols-2 gap-3"><Summary label="학급 인원" value={`${draft.students.length}명`} /><Summary label="예외 문구" value={`${exceptions}명`} /><Summary label="양식 정원" value="최대 40명" /><Summary label="확인자" value={draft.confirmTeacher || '-'} /></div>{errors.length > 0 && <div className="mt-4 max-h-40 overflow-y-auto rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm font-semibold text-rose-900 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-100">{errors.slice(0, 8).map(error => <p key={error}>• {error}</p>)}</div>}<div className="mt-4 grid gap-2"><button disabled={busy || errors.length > 0} onClick={() => void saveDocument('hwpx')} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 font-black text-white disabled:opacity-50"><Download size={18} />{busy ? '문서 만드는 중…' : 'HWPX 다운로드'}</button><button disabled={busy || errors.length > 0} onClick={() => void saveDocument('pdf')} className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-3 font-black text-white disabled:opacity-50"><FileCheck2 size={18} />PDF 다운로드</button><button disabled={busy || errors.length > 0} onClick={() => void printDocument()} className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-700 bg-white px-4 py-3 font-black text-slate-950 disabled:opacity-50 dark:border-slate-300 dark:bg-slate-900 dark:text-white"><Printer size={18} />바로 인쇄</button></div>{message && <p className="mt-4 rounded-xl bg-slate-100 p-3 text-sm font-bold text-slate-950 dark:bg-slate-800 dark:text-white">{message}</p>}</Panel></aside>
  </div>
}

function LocalOnlyNotice() {
  return (
    <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 px-5 py-4 text-emerald-950 shadow-sm dark:border-emerald-400 dark:bg-emerald-950/60 dark:text-emerald-50">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 shrink-0" size={24} />
        <div>
          <p className="text-base font-black">학생 명단과 확인서 파일은 이 PC에만 저장됩니다.</p>
          <p className="mt-1 text-sm font-bold">학교 공유 서버·구글시트·외부 서버로 전송하거나 업로드하지 않습니다. 발급·검증 작업은 모두 현재 PC 안에서만 처리됩니다.</p>
        </div>
      </div>
    </div>
  )
}

function ClassIssuanceTab() {
  const teacherName = useAppStore(state => state.config.teacherName)
  const [draft, setDraft] = useState<VolunteerCertificateDraft>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CLASS_DRAFT_KEY) || '{}') as Partial<VolunteerCertificateDraft>
      return { ...emptyVolunteerDraft(teacherName), ...saved, students: Array.isArray(saved.students) ? saved.students.map(student => ({ ...student, studentId: volunteerStudentId(student.studentId) })) : [] }
    } catch { return emptyVolunteerDraft(teacherName) }
  })
  const [roster, setRoster] = useState<SharedStudentRoster | null>(null)
  const [selectedClass, setSelectedClass] = useState('')
  const [commonHours, setCommonHours] = useState<number | string>(1)
  const [loadingRoster, setLoadingRoster] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [storeCopy, setStoreCopy] = useState(true)
  const errors = useMemo(() => validateIssuanceDraft(draft), [draft])
  const capacity = draft.students.length <= 20 ? 20 : draft.students.length <= 40 ? 40 : draft.students.length <= 60 ? 60 : 68
  const classOptions = useMemo(() => roster ? [...new Set(roster.students.map(student => `${student.grade}-${student.className}`))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true })) : [], [roster])

  useEffect(() => { localStorage.setItem(CLASS_DRAFT_KEY, JSON.stringify(draft)) }, [draft])
  useEffect(() => { void loadClassRoster() }, [])

  const update = <K extends keyof VolunteerCertificateDraft>(key: K, value: VolunteerCertificateDraft[K]) => setDraft(current => ({ ...current, [key]: value }))
  const updateStudent = (id: string, patch: Partial<VolunteerStudentRow>) => update('students', draft.students.map(row => row.id === id ? { ...row, ...patch } : row))

  async function loadClassRoster(force = false) {
    setLoadingRoster(true)
    try {
      const next = await getSharedStudentRoster(force)
      setRoster(next)
      if (!next?.students.length) setMessage('공유 학생 명렬을 불러오지 못했습니다. 관리자에게 학생 명렬 등록 상태를 확인해 달라고 요청하세요.')
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setLoadingRoster(false) }
  }

  const chooseClass = (classLabel: string) => {
    setSelectedClass(classLabel)
    if (!roster || !classLabel) { update('students', []); return }
    const [grade, className] = classLabel.split('-')
    const students = roster.students
      .filter(student => student.grade === grade && student.className === className)
      .sort((a, b) => Number(a.number) - Number(b.number) || a.studentId.localeCompare(b.studentId, 'ko'))
      .map(student => createVolunteerRow({ studentId: volunteerStudentId(student.studentId), name: student.name, hours: commonHours, remarks: '' }))
    update('students', students)
    setMessage(`${grade}학년 ${className}반 ${students.length}명의 명렬을 불러왔습니다. 결석·결과 등 예외 학생만 표시해 주세요.`)
  }

  const changeCommonHours = (value: string) => {
    const next = value === '' ? '' : Number(value)
    setCommonHours(next)
    setDraft(current => ({ ...current, students: current.students.map(student => student.remarks ? student : { ...student, hours: next }) }))
  }

  const setException = (id: string, reason: string) => {
    updateStudent(id, { remarks: reason, hours: reason || commonHours })
  }

  const issueHwp = async () => {
    if (errors.length) { setMessage(errors[0]); return }
    setBusy(true)
    try {
      const bytes = await window.electron.buildVolunteerHwp(draft)
      const safeActivity = draft.activityName.replace(/[\\/:*?"<>|]/g, '_')
      const fileName = `봉사활동_확인서_${selectedClass || '반별'}_${safeActivity}_${draft.startDate}.hwp`
      const saved = await window.electron.saveFileDialog(fileName, bytes)
      if (!saved) { setMessage('저장을 취소했습니다.'); return }
      if (storeCopy) await window.electron.storeGeneratedVolunteerHwp(fileName, bytes)
      setMessage(`반별 HWP 확인서를 저장했습니다.${storeCopy ? ' 검증용 로컬 보관함에도 복사했습니다.' : ''}`)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  return <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
    <section className="space-y-5">
      <Panel title="1. 반 명렬 불러오기" subtitle="공유 학생 명렬 원본은 수정하지 않고 선택한 반을 발급용 명단으로만 복사합니다.">
        <div className="grid gap-3 md:grid-cols-[1fr_180px_auto]">
          <Field label="학급 선택 *"><select value={selectedClass} onChange={event => chooseClass(event.target.value)}><option value="">학급을 선택하세요</option>{classOptions.map(value => <option key={value} value={value}>{value}반</option>)}</select></Field>
          <Field label="학급 공통 시수 *"><input type="number" min="0.5" step="0.5" value={commonHours} onChange={event => changeCommonHours(event.target.value)} /></Field>
          <button type="button" onClick={() => void loadClassRoster(true)} disabled={loadingRoster} className="self-end rounded-xl border border-slate-300 px-4 py-3 text-sm font-black dark:border-slate-600"><RefreshCw size={15} className={clsx('mr-1 inline', loadingRoster && 'animate-spin')} />명렬 새로고침</button>
        </div>
        <p className="mt-3 rounded-xl bg-blue-50 p-3 text-xs font-bold text-blue-950 dark:bg-blue-950/50 dark:text-blue-100">선택한 반 전체에 공통 시수가 입력됩니다. 예외 사유를 입력한 학생은 시수 대신 `결석`, `결과`, `조퇴` 등의 문구가 확인서에 표시됩니다.</p>
      </Panel>

      <Panel title="2. 활동 정보 입력" subtitle="봉사활동 확인서에 들어갈 내용을 입력합니다.">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Field label="봉사활동명 *"><input value={draft.activityName} onChange={event => update('activityName', event.target.value)} /></Field>
          <Field label="활동 시작일 *"><input type="date" value={draft.startDate} onChange={event => update('startDate', event.target.value)} /></Field>
          <Field label="활동 종료일 *"><input type="date" value={draft.endDate} onChange={event => update('endDate', event.target.value)} /></Field>
          <Field label="활동 기관 *"><input value={draft.institution} onChange={event => update('institution', event.target.value)} /></Field>
          <Field label="활동 장소"><input value={draft.location} onChange={event => update('location', event.target.value)} /></Field>
          <Field label="활동 영역"><select value={draft.area} onChange={event => update('area', event.target.value as VolunteerCertificateDraft['area'])}><option value="neighbor">이웃돕기활동</option><option value="environment">환경보호활동</option><option value="campaign">캠페인활동</option></select></Field>
          <Field label="활동 내용 *" wide><input value={draft.activityContent} onChange={event => update('activityContent', event.target.value)} /></Field>
          <Field label="확인 교사 *"><input value={draft.confirmTeacher} onChange={event => update('confirmTeacher', event.target.value)} /></Field>
          <Field label="공통 비고"><input value={draft.commonRemarks} onChange={event => update('commonRemarks', event.target.value)} /></Field>
        </div>
      </Panel>

      <Panel title="3. 학생별 예외 확인" subtitle="정상 참여 학생은 그대로 두고 결석·결과 등 예외가 있는 학생만 입력합니다.">
        <datalist id="volunteer-exception-options"><option value="결석" /><option value="결과" /><option value="조퇴" /><option value="지각" /><option value="병결" /><option value="인정결석" /><option value="미참여" /></datalist>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700"><table className="w-full min-w-[650px] text-sm"><thead className="bg-slate-100 dark:bg-slate-800"><tr><th className="w-16 p-2">번호</th><th className="w-24 p-2">학번</th><th className="p-2">이름</th><th className="w-44 p-2">예외 사유</th><th className="w-28 p-2">출력 내용</th></tr></thead><tbody>{draft.students.map((student, index) => <tr key={student.id} className="border-t border-slate-200 dark:border-slate-700"><td className="p-2 text-center font-bold">{index + 1}</td><td className="p-2 text-center font-black">{student.studentId}</td><td className="p-2 font-bold">{student.name}</td><td className="p-2"><input list="volunteer-exception-options" value={student.remarks} onChange={event => setException(student.id, event.target.value)} placeholder="정상 참여 시 비워둠" /></td><td className={clsx('p-2 text-center font-black', student.remarks ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300')}>{student.remarks || `${commonHours}시간`}</td></tr>)}</tbody></table>{!draft.students.length && <p className="p-8 text-center text-sm font-bold text-slate-600 dark:text-slate-300">학급을 선택하면 반 전체 명렬이 표시됩니다.</p>}</div>
      </Panel>
    </section>

    <aside className="space-y-5"><Panel title="4. 확인하고 발급" subtitle="반 명렬과 예외 내용을 확인한 뒤 한글 파일을 저장합니다."><div className="grid grid-cols-2 gap-3"><Summary label="학급 인원" value={`${draft.students.length}명`} /><Summary label="예외 학생" value={`${draft.students.filter(student => student.remarks).length}명`} /><Summary label="공통 시수" value={`${commonHours || '-'}시간`} /><Summary label="선택 양식" value={draft.students.length > 68 ? '분할 필요' : `${capacity}명 고정 양식`} /></div>{errors.length > 0 && <div className="mt-4 max-h-40 overflow-y-auto rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm font-semibold text-rose-900 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-100">{errors.slice(0, 8).map(error => <p key={error}>• {error}</p>)}</div>}<label className="mt-4 flex items-start gap-2 rounded-xl border border-slate-200 p-3 text-sm font-bold dark:border-slate-700"><input type="checkbox" className="mt-1" checked={storeCopy} onChange={event => setStoreCopy(event.target.checked)} /><span>발급한 HWP를 검증용 로컬 보관함에도 저장</span></label><button disabled={busy || errors.length > 0} onClick={() => void issueHwp()} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 font-black text-white disabled:opacity-50"><Download size={18} />{busy ? 'HWP 만드는 중…' : '반별 한글(HWP) 확인서 저장'}</button>{message && <p className="mt-4 rounded-xl bg-slate-100 p-3 text-sm font-bold dark:bg-slate-800">{message}</p>}</Panel></aside>
  </div>
}

function IssuanceTab() {
  const teacherName = useAppStore(state => state.config.teacherName)
  const [draft, setDraft] = useState<VolunteerCertificateDraft>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') as Partial<VolunteerCertificateDraft>
      return {
        ...emptyVolunteerDraft(teacherName),
        ...saved,
        students: Array.isArray(saved.students)
          ? saved.students.map(student => ({ ...student, studentId: volunteerStudentId(student.studentId) }))
          : [],
      }
    }
    catch { return emptyVolunteerDraft(teacherName) }
  })
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [storeCopy, setStoreCopy] = useState(true)
  const errors = useMemo(() => validateIssuanceDraft(draft), [draft])
  const capacity = draft.students.length <= 20 ? 20 : draft.students.length <= 40 ? 40 : draft.students.length <= 60 ? 60 : 68

  useEffect(() => { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) }, [draft])

  const update = <K extends keyof VolunteerCertificateDraft>(key: K, value: VolunteerCertificateDraft[K]) => setDraft(current => ({ ...current, [key]: value }))
  const updateStudent = (id: string, patch: Partial<VolunteerStudentRow>) => update('students', draft.students.map(row => row.id === id ? { ...row, ...patch } : row))

  const importExcel = async () => {
    const path = await window.electron.openFileDialog([{ name: '학생 명단 Excel', extensions: ['xlsx', 'xls'] }])
    if (!path) return
    try {
      const rows = parseRosterWorkbook(await window.electron.readFile(path))
      update('students', rows)
      setMessage(`${rows.length}명의 명단을 불러왔습니다. 시수와 이름을 확인해 주세요.`)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
  }

  const downloadRosterTemplate = async () => {
    try {
      const saved = await window.electron.saveFileDialog(
        '봉사활동_확인서_학생명단_입력양식.xlsx',
        buildVolunteerRosterTemplate(),
      )
      setMessage(saved
        ? 'Excel 명단 양식을 저장했습니다. 4행 아래에 학번·이름·실제 시수·비고를 입력한 뒤 불러와 주세요.'
        : 'Excel 명단 양식 저장을 취소했습니다.')
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
  }

  const applyPaste = () => {
    const rows = parseRosterPaste(paste)
    if (!rows.length) { setMessage('붙여넣은 내용에서 학번과 이름을 찾지 못했습니다.'); return }
    update('students', rows)
    setMessage(`${rows.length}명의 붙여넣기 명단을 적용했습니다.`)
  }

  const issueHwp = async () => {
    if (errors.length) { setMessage(errors[0]); return }
    setBusy(true)
    try {
      const bytes = await window.electron.buildVolunteerHwp(draft)
      const safeActivity = draft.activityName.replace(/[\\/:*?"<>|]/g, '_')
      const fileName = `봉사활동_확인서_${safeActivity}_${draft.startDate}.hwp`
      const saved = await window.electron.saveFileDialog(fileName, bytes)
      if (!saved) { setMessage('저장을 취소했습니다.'); return }
      if (storeCopy) await window.electron.storeGeneratedVolunteerHwp(fileName, bytes)
      setMessage(`HWP 확인서를 저장했습니다.${storeCopy ? ' 검증용 로컬 보관함에도 복사했습니다.' : ''}`)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
      <section className="space-y-5">
        <Panel title="1. 활동 정보 입력" subtitle="첨부된 웅천고 확인서 양식의 항목에 그대로 들어갑니다.">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Field label="봉사활동명 *"><input value={draft.activityName} onChange={e => update('activityName', e.target.value)} placeholder="예: 도서관 도우미" /></Field>
            <Field label="활동 시작일 *"><input type="date" value={draft.startDate} onChange={e => update('startDate', e.target.value)} /></Field>
            <Field label="활동 종료일 *"><input type="date" value={draft.endDate} onChange={e => update('endDate', e.target.value)} /></Field>
            <Field label="활동 기관 *"><input value={draft.institution} onChange={e => update('institution', e.target.value)} /></Field>
            <Field label="활동 장소"><input value={draft.location} onChange={e => update('location', e.target.value)} /></Field>
            <Field label="활동 영역"><select value={draft.area} onChange={e => update('area', e.target.value as VolunteerCertificateDraft['area'])}><option value="neighbor">이웃돕기활동</option><option value="environment">환경보호활동</option><option value="campaign">캠페인활동</option></select></Field>
            <Field label="활동 내용 *" wide><input value={draft.activityContent} onChange={e => update('activityContent', e.target.value)} placeholder="나이스에 입력할 활동 내용과 같은 표현을 권장합니다." /></Field>
            <Field label="확인 교사 *"><input value={draft.confirmTeacher} onChange={e => update('confirmTeacher', e.target.value)} /></Field>
            <Field label="공통 비고"><input value={draft.commonRemarks} onChange={e => update('commonRemarks', e.target.value)} /></Field>
          </div>
        </Panel>

        <Panel title="2. 학생 명단 입력" subtitle="먼저 전용 Excel 양식을 내려받아 작성한 뒤 불러오는 방법을 권장합니다.">
          <div className="flex flex-wrap gap-2">
            <ActionButton onClick={downloadRosterTemplate} icon={<Download size={15} />}>명단 Excel 양식 내려받기</ActionButton>
            <ActionButton onClick={importExcel} icon={<Upload size={15} />}>Excel 명단 불러오기</ActionButton>
            <ActionButton onClick={() => update('students', [...draft.students, createVolunteerRow()])} icon={<Plus size={15} />}>빈 학생 추가</ActionButton>
            <ActionButton onClick={() => update('students', [])} icon={<Trash2 size={15} />} danger>명단 비우기</ActionButton>
          </div>
          <div className="mt-3 rounded-xl bg-blue-50 p-3 text-sm font-bold text-blue-950 dark:bg-blue-950/50 dark:text-blue-100">전용 양식의 열 순서를 그대로 사용하면 안정적으로 불러옵니다. 봉사활동 확인서와 나이스 봉사자료는 4자리 학번을 사용하며, 5자리 학번을 넣어도 자동으로 4자리로 바꿉니다.</div>
          <div className="mt-4 grid gap-3 lg:grid-cols-[1fr_auto]">
            <textarea value={paste} onChange={e => setPaste(e.target.value)} rows={4} placeholder={'Excel·한글 표에서 복사한 내용을 여기에 붙여넣으세요.\n학번\t이름\t시수\t비고'} />
            <button onClick={applyPaste} className="rounded-xl bg-slate-800 px-5 py-3 text-sm font-bold text-white dark:bg-slate-200 dark:text-slate-900">붙여넣기 적용</button>
          </div>
          <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
            <table className="w-full min-w-[700px] text-sm">
              <thead className="bg-slate-100 dark:bg-slate-800"><tr><th className="w-14 p-2">번호</th><th className="p-2">학번</th><th className="p-2">이름</th><th className="w-28 p-2">실제 시수</th><th className="p-2">비고</th><th className="w-14 p-2"></th></tr></thead>
              <tbody>{draft.students.map((row, index) => <tr key={row.id} className="border-t border-slate-200 dark:border-slate-700"><td className="p-2 text-center font-bold">{index + 1}</td><td className="p-2"><input inputMode="numeric" maxLength={5} value={row.studentId} onChange={e => updateStudent(row.id, { studentId: e.target.value.replace(/\D/g, '').slice(0, 5) })} onBlur={() => updateStudent(row.id, { studentId: volunteerStudentId(row.studentId) })} /></td><td className="p-2"><input value={row.name} onChange={e => updateStudent(row.id, { name: e.target.value })} /></td><td className="p-2"><input type="number" min="0.5" step="0.5" value={row.hours} onChange={e => updateStudent(row.id, { hours: e.target.value === '' ? '' : Number(e.target.value) })} /></td><td className="p-2"><input value={row.remarks} onChange={e => updateStudent(row.id, { remarks: e.target.value })} /></td><td className="p-2"><button onClick={() => update('students', draft.students.filter(item => item.id !== row.id))} className="rounded-lg p-2 text-rose-700 hover:bg-rose-50 dark:text-rose-300"><Trash2 size={15} /></button></td></tr>)}</tbody>
            </table>
            {!draft.students.length && <p className="p-8 text-center text-sm font-semibold text-slate-600 dark:text-slate-300">아직 입력된 학생이 없습니다.</p>}
          </div>
        </Panel>
      </section>

      <aside className="space-y-5">
        <Panel title="3. 확인하고 발급" subtitle="학생 수에 맞는 고정 양식을 자동 선택합니다.">
          <div className="grid grid-cols-2 gap-3">
            <Summary label="입력 인원" value={`${draft.students.length}명`} />
            <Summary label="선택 양식" value={draft.students.length > 68 ? '분할 필요' : `${capacity}명 고정 양식`} />
          </div>
          <div className="mt-4 rounded-xl bg-amber-50 p-4 text-sm font-bold text-amber-950 dark:bg-amber-950/50 dark:text-amber-100">
            모든 학생의 시수 칸에 실제 시수를 각각 입력합니다. 따옴표(″)로 반복 표기하지 않습니다.
          </div>
          {errors.length > 0 && <div className="mt-4 max-h-40 overflow-y-auto rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm font-semibold text-rose-900 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-100">{errors.slice(0, 8).map(error => <p key={error}>• {error}</p>)}</div>}
          <label className="mt-4 flex items-start gap-2 rounded-xl border border-slate-200 p-3 text-sm font-bold dark:border-slate-700"><input type="checkbox" className="mt-1" checked={storeCopy} onChange={e => setStoreCopy(e.target.checked)} /><span>발급한 HWP를 검증용 로컬 보관함에도 저장<br /><small className="font-semibold text-slate-600 dark:text-slate-300">이 PC 안에만 복사되며 직접 삭제하기 전까지 유지됩니다.</small></span></label>
          <button disabled={busy || errors.length > 0} onClick={issueHwp} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 font-black text-white disabled:cursor-not-allowed disabled:opacity-50"><Download size={18} />{busy ? 'HWP 만드는 중…' : '한글(HWP) 확인서 저장'}</button>
          <button onClick={() => { const next = emptyVolunteerDraft(teacherName); setDraft(next); setPaste(''); setMessage('입력 내용을 초기화했습니다.') }} className="mt-2 w-full rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold dark:border-slate-600">새 확인서 작성</button>
          {message && <p className="mt-4 rounded-xl bg-slate-100 p-3 text-sm font-bold dark:bg-slate-800">{message}</p>}
        </Panel>
        <Panel title="고정 양식 기준" subtitle="칸을 임의로 늘리지 않아 서식 깨짐을 줄입니다.">
          <ul className="space-y-2 text-sm font-semibold"><li>1~20명: 1열 20명 양식</li><li>21~40명: 2열 40명 양식</li><li>41~60명: 2열 60명 양식</li><li>61~68명: 2열 68명 양식</li><li className="text-rose-700 dark:text-rose-300">69명 이상은 한 장 가독성을 위해 명단을 나누어 발급</li></ul>
        </Panel>
      </aside>
    </div>
  )
}

function VerificationTab() {
  const [files, setFiles] = useState<StoredVolunteerHwp[]>([])
  const [neisDatasets, setNeisDatasets] = useState<StoredVolunteerNeisDataset[]>(loadNeisDatasets)
  const [roster, setRoster] = useState<SharedStudentRoster | null>(null)
  const [rosterLoading, setRosterLoading] = useState(false)
  const [comparison, setComparison] = useState<VolunteerRosterComparisonResult | null>(null)
  const [selectedClass, setSelectedClass] = useState('all')
  const [message, setMessage] = useState('')
  const [importProgress, setImportProgress] = useState('')
  const [busy, setBusy] = useState(false)
  const [editingFile, setEditingFile] = useState<StoredVolunteerHwp | null>(null)
  const [editingForms, setEditingForms] = useState<ParsedVolunteerForm[]>([])
  const [coordinatorGeneratorOpen, setCoordinatorGeneratorOpen] = useState(false)
  const [coordinatorSource, setCoordinatorSource] = useState<StoredVolunteerHwp | null>(null)
  const [manualDecisions, setManualDecisions] = useState<Record<string, ManualDecision>>(loadManualDecisions)

  const refresh = async () => {
    const items = await window.electron.listVolunteerHwp()
    setFiles(items)
  }
  const loadRoster = async (force = false) => {
    setRosterLoading(true)
    try {
      const next = await getSharedStudentRoster(force)
      setRoster(next)
      return next
    } finally { setRosterLoading(false) }
  }
  useEffect(() => { void refresh(); void loadRoster() }, [])
  useEffect(() => { localStorage.setItem(NEIS_DATASETS_KEY, JSON.stringify(neisDatasets)) }, [neisDatasets])
  useEffect(() => { localStorage.setItem(MANUAL_DECISIONS_KEY, JSON.stringify(manualDecisions)) }, [manualDecisions])

  const openGenerated = async (file: StoredVolunteerHwp) => {
    setBusy(true)
    try {
      const forms = file.forms?.length ? file.forms : await window.electron.parseVolunteerHwp(file.id)
      setCoordinatorSource({ ...file, forms })
      setCoordinatorGeneratorOpen(true)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const importHwp = async () => {
    const paths = await window.electron.openFilesDialog([{ name: '봉사활동 확인서(HWP·PDF)', extensions: ['hwp', 'pdf'] }])
    if (!paths.length) return
    setBusy(true)
    setImportProgress('확인서 파일을 준비하고 있습니다.')
    try {
      const current = [...files]
      let added = 0
      let skipped = 0
      for (const path of paths) {
        const sha256 = await hashBytes(await window.electron.readFile(path))
        const duplicate = current.find(file => file.sha256 === sha256)
        const allowDuplicate = duplicate
          ? confirm(`동일한 확인서 파일이 이미 등록되어 있습니다.\n\n기존 파일: ${duplicate.originalName}\n추가 파일: ${fileNameFromPath(path)}\n\n그래도 중복 등록하시겠습니까? 등록하면 검증 결과의 중복 자료에 표시됩니다.`)
          : false
        if (duplicate && !allowDuplicate) { skipped += 1; continue }
        if (path.toLowerCase().endsWith('.pdf')) {
          setImportProgress(`PDF 문서 형식을 확인하고 있습니다: ${fileNameFromPath(path)} · 스캔 문서이면 이 PC에서 오프라인 OCR을 실행하므로 페이지당 수 초가 걸릴 수 있습니다.`)
        } else {
          setImportProgress(`HWP 확인서를 읽고 있습니다: ${fileNameFromPath(path)}`)
        }
        const stored = await withOptionalTool(()=>window.electron.importVolunteerHwp(path, allowDuplicate))
        current.push(stored)
        added += 1
      }
      await refresh()
      setComparison(null)
      setMessage(`${added}개 확인서를 이 PC의 검증용 보관함에 추가했습니다.${skipped ? ` 중복 등록을 취소한 ${skipped}개는 건너뛰었습니다.` : ''}`)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false); setImportProgress('') }
  }

  const editOcr = async (file: StoredVolunteerHwp) => {
    setBusy(true)
    try {
      setEditingForms(await window.electron.parseVolunteerHwp(file.id))
      setEditingFile(file)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const saveOcr = async () => {
    if (!editingFile) return
    setBusy(true)
    try {
      await window.electron.updateVolunteerForms(editingFile.id, editingForms)
      await refresh()
      setEditingFile(null)
      setEditingForms([])
      setComparison(null)
      setMessage('PDF OCR 확인 결과를 이 PC의 로컬 보관함에 저장했습니다.')
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const alignOcrNamesWithRoster = async () => {
    const currentRoster = roster || await loadRoster(true)
    if (!currentRoster?.students.length) { setMessage('서버 학생 명렬을 불러오지 못했습니다.'); return }
    const names = new Map(currentRoster.students.map(student => [volunteerStudentId(student.studentId), student.name]))
    let changed = 0
    setEditingForms(current => current.map(form => ({
      ...form,
      participants: form.participants.map(student => {
        const expected = names.get(volunteerStudentId(student.studentId))
        if (!expected || expected === student.name) return student
        changed += 1
        return { ...student, name: expected }
      }),
    })))
    setMessage(`OCR 이름 ${changed}건을 서버 학생 명렬의 학번 기준으로 맞췄습니다. 원본 PDF와 한 번 더 확인한 뒤 저장해 주세요.`)
  }

  const correctOcrStudentWithRoster = async (formIndex: number, studentIndex: number, mode: 'name' | 'studentId') => {
    const currentRoster = roster || await loadRoster(true)
    if (!currentRoster?.students.length) { setMessage('서버 학생 명렬을 불러오지 못했습니다.'); return }
    const student = editingForms[formIndex]?.participants[studentIndex]
    if (!student) return
    if (mode === 'name') {
      const studentId = volunteerStudentId(student.studentId)
      const official = currentRoster.students.find(item => volunteerStudentId(item.studentId) === studentId)
      if (!official) { setMessage(`${student.studentId || '학번 없음'}에 해당하는 학생을 학교 명렬에서 찾지 못했습니다.`); return }
      updateOcrStudent(setEditingForms, formIndex, studentIndex, {
        studentId,
        name: official.name,
        correctionNote: `OCR 이름맞추기: ${student.name || '-'} → ${official.name}`,
      })
      setMessage(`${studentId} 학생 이름을 학교 명렬의 '${official.name}'으로 맞췄습니다.`)
      return
    }

    const normalizedName = student.name.replace(/\s+/g, '')
    let candidates = currentRoster.students.filter(item => item.name.replace(/\s+/g, '') === normalizedName)
    const currentId = volunteerStudentId(student.studentId)
    if (/^[1-3]\d{3}$/.test(currentId)) {
      const sameClass = candidates.filter(item => volunteerStudentId(item.studentId).slice(0, 2) === currentId.slice(0, 2))
      if (sameClass.length) candidates = sameClass
    }
    if (candidates.length !== 1) {
      setMessage(candidates.length ? `'${student.name}' 동명이인이 ${candidates.length}명이라 학번을 자동으로 정할 수 없습니다.` : `'${student.name}' 학생을 학교 명렬에서 찾지 못했습니다.`)
      return
    }
    const official = candidates[0]
    const nextId = volunteerStudentId(official.studentId)
    updateOcrStudent(setEditingForms, formIndex, studentIndex, {
      studentId: nextId,
      name: official.name,
      correctionNote: `OCR 학번맞추기: ${student.studentId || '-'} → ${nextId}`,
    })
    setMessage(`${official.name} 학생 학번을 학교 명렬의 ${nextId}로 맞췄습니다.`)
  }

  const alignOcrFormWithClassRoster = async (formIndex: number) => {
    const currentRoster = roster || await loadRoster(true)
    if (!currentRoster?.students.length) { setMessage('서버 학생 명렬을 불러오지 못했습니다.'); return }
    const form = editingForms[formIndex]
    if (!form) return
    const classCounts = new Map<string, number>()
    for (const participant of form.participants) {
      const id = volunteerStudentId(participant.studentId)
      if (/^[1-3]\d{3}$/.test(id)) classCounts.set(id.slice(0, 2), (classCounts.get(id.slice(0, 2)) ?? 0) + 1)
    }
    const classKey = [...classCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
    if (!classKey) { setMessage('이 확인서에서 학년·반을 판단할 수 있는 정상 학번을 찾지 못했습니다.'); return }
    const classRoster = currentRoster.students.filter(student => volunteerStudentId(student.studentId).slice(0, 2) === classKey)
    const byId = new Map(classRoster.map(student => [volunteerStudentId(student.studentId), student]))
    const byName = new Map<string, typeof classRoster>()
    for (const student of classRoster) {
      const key = student.name.replace(/\s+/g, '')
      byName.set(key, [...(byName.get(key) ?? []), student])
    }
    let changed = 0
    setEditingForms(current => current.map((item, index) => index !== formIndex ? item : {
      ...item,
      participants: item.participants.map(participant => {
        const currentId = volunteerStudentId(participant.studentId)
        const officialById = byId.get(currentId)
        if (officialById) {
          if (participant.name === officialById.name && participant.studentId === currentId) return participant
          changed += 1
          return { ...participant, studentId: currentId, name: officialById.name, correctionNote: `OCR ${classKey[0]}-${Number(classKey[1])}반 명렬 자동교정` }
        }
        const sameName = byName.get(participant.name.replace(/\s+/g, '')) ?? []
        if (sameName.length !== 1) return participant
        changed += 1
        return { ...participant, studentId: volunteerStudentId(sameName[0].studentId), name: sameName[0].name, correctionNote: `OCR ${classKey[0]}-${Number(classKey[1])}반 명렬 자동교정` }
      }),
    }))
    setMessage(`${classKey[0]}학년 ${Number(classKey[1])}반 학교 명렬을 기준으로 OCR 학번·이름 ${changed}건을 맞췄습니다. 저장 전에 원본 PDF와 확인해 주세요.`)
  }

  const importNeis = async () => {
    const paths = await window.electron.openFilesDialog([{ name: '나이스 XLS data', extensions: ['xlsx', 'xls'] }])
    if (!paths.length) return
    setBusy(true)
    try {
      const next = [...neisDatasets]
      let added = 0
      let skipped = 0
      let recordCount = 0
      for (const path of paths) {
        const bytes = await window.electron.readFile(path)
        const sha256 = await hashBytes(bytes)
        const duplicate = next.find(dataset => dataset.sha256 === sha256)
        if (duplicate && !confirm(`동일한 나이스 파일이 이미 등록되어 있습니다.\n\n기존 파일: ${duplicate.originalName}\n추가 파일: ${fileNameFromPath(path)}\n\n그래도 중복 등록하시겠습니까? 등록하면 검증 결과의 중복 자료에 표시됩니다.`)) { skipped += 1; continue }
        const records = parseNeisVolunteerWorkbook(bytes)
        next.push({
          id: crypto.randomUUID(),
          originalName: fileNameFromPath(path),
          importedAt: new Date().toISOString(),
          sha256,
          recordCount: records.length,
          studentCount: new Set(records.map(record => volunteerStudentId(record.studentId))).size,
          records,
        })
        added += 1
        recordCount += records.length
      }
      setNeisDatasets(next)
      setComparison(null)
      setMessage(`${added}개 나이스 파일에서 ${recordCount}건을 누적했습니다.${skipped ? ` 중복 등록을 취소한 ${skipped}개는 건너뛰었습니다.` : ''}`)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const buildComparison = async (fileList: StoredVolunteerHwp[], currentRoster: SharedStudentRoster) => {
    const hwpSources = await Promise.all(fileList.map(async file => ({
      id: file.id,
      originalName: file.originalName,
      forms: await window.electron.parseVolunteerHwp(file.id),
    })))
    return compareVolunteerRosterSources(neisDatasets, hwpSources, currentRoster.students)
  }

  const verify = async () => {
    if (!files.length) { setMessage('먼저 확인서 HWP 또는 PDF 파일을 한 개 이상 추가해 주세요.'); return }
    if (!neisDatasets.length) { setMessage('먼저 나이스 XLS data 파일을 한 개 이상 누적해 주세요.'); return }
    setBusy(true)
    try {
      const currentRoster = roster || await loadRoster(true)
      if (!currentRoster?.students.length) throw new Error('학교 공유 서버의 학생 명렬을 불러오지 못했습니다. 학교 공유 서비스 연결을 확인해 주세요.')
      const result = await buildComparison(files, currentRoster)
      setComparison(result)
      const validIds = new Set([...result.rows, ...result.unclassified].map(manualDecisionKey))
      setManualDecisions(current => Object.fromEntries(Object.entries(current).filter(([id]) => validIds.has(id))))
      setSelectedClass('all')
      const problemCount = result.rows.filter(row => row.status !== 'matched'
        && !(row.status === 'neis-only' && manualDecisions[manualDecisionKey(row)] === 'confirmed')
        && !(row.status === 'hwp-only' && manualDecisions[manualDecisionKey(row)] === 'deleted')).length
        + result.unclassified.length + result.duplicates.length
      setMessage(problemCount
        ? `전체 누적 자료 검증을 마쳤습니다. 활동 누락·미분류·중복 미처리 항목 ${problemCount}건이 있습니다.`
        : `검증 완료: ${result.rows.length}개 활동 기록이 일치하거나 수기 처리되었습니다.`)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const correctUnclassified = async (row: VolunteerRosterComparisonRow, studentId: string, name: string, correction: string) => {
    const target = row.correctionTarget
    if (!target) { setMessage('수정할 확인서 원본 위치를 찾지 못했습니다.'); return }
    const nextId = volunteerStudentId(studentId)
    const nextName = name.trim()
    if (!/^[1-3]\d{3}$/.test(nextId) || !nextName) { setMessage('수정할 4자리 학번과 학생 이름을 확인해 주세요.'); return }
    setBusy(true)
    try {
      const forms = await window.electron.parseVolunteerHwp(target.sourceId)
      const formPosition = forms.findIndex(form => form.formIndex === target.formIndex)
      const formIndex = formPosition >= 0 ? formPosition : target.formIndex
      const participant = forms[formIndex]?.participants[target.participantIndex]
      if (!participant) throw new Error('수정할 확인서 학생 행을 찾지 못했습니다.')
      const note = `${correction}: ${participant.studentId || '-'} ${participant.name || '-'} → ${nextId} ${nextName}`
      const nextForms = forms.map((form, currentFormIndex) => currentFormIndex === formIndex ? {
        ...form,
        participants: form.participants.map((student, currentStudentIndex) => currentStudentIndex === target.participantIndex ? { ...student, studentId: nextId, name: nextName, correctionNote: note } : student),
      } : form)
      const updated = await window.electron.updateVolunteerForms(target.sourceId, nextForms)
      const nextFiles = files.map(file => file.id === updated.id ? updated : file)
      setFiles(nextFiles)
      const currentRoster = roster || await loadRoster(true)
      if (!currentRoster?.students.length) throw new Error('학교 공유 서버의 학생 명렬을 불러오지 못했습니다.')
      const result = await buildComparison(nextFiles, currentRoster)
      setComparison(result)
      const stillUnclassified = result.unclassified.some(item => item.correctionTarget?.sourceId === target.sourceId && item.correctionTarget.formIndex === target.formIndex && item.correctionTarget.participantIndex === target.participantIndex)
      // 여러 OCR 오류를 연속으로 고칠 수 있도록 성공 여부와 관계없이 미분류 탭을 유지한다.
      setSelectedClass('unclassified')
      setMessage(stillUnclassified ? '수정 내용이 학생 명렬과 아직 일치하지 않습니다. 학번과 이름을 다시 확인해 주세요.' : `${nextId} ${nextName} 학생으로 수기 수정했습니다. 계속 수정할 수 있도록 미분류 탭을 유지합니다.`)
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const remove = async (id: string) => {
    if (!confirm('이 PC의 앱 보관함에 있는 확인서 자료만 삭제합니다. 원래 HWP·PDF 파일과 학교 학생 명렬은 삭제되지 않습니다. 계속하시겠습니까?')) return
    await window.electron.deleteVolunteerHwp(id)
    setComparison(null)
    await refresh()
  }

  const removeNeis = (id: string) => {
    if (!confirm('이 PC에 누적한 나이스 자료만 삭제합니다. 원래 Excel 파일은 삭제되지 않습니다. 계속하시겠습니까?')) return
    setNeisDatasets(current => current.filter(dataset => dataset.id !== id))
    setComparison(null)
  }

  const counts = useMemo(() => comparison ? {
    matched: comparison.rows.filter(row => row.status === 'matched').length,
    neisOnly: comparison.rows.filter(row => row.status === 'neis-only' && manualDecisions[manualDecisionKey(row)] !== 'confirmed').length,
    hwpOnly: comparison.rows.filter(row => row.status === 'hwp-only' && manualDecisions[manualDecisionKey(row)] !== 'deleted').length,
    manualConfirmed: comparison.rows.filter(row => manualDecisions[manualDecisionKey(row)] === 'confirmed').length,
    manualDeleted: comparison.rows.filter(row => manualDecisions[manualDecisionKey(row)] === 'deleted').length,
    unclassified: comparison.unclassified.length,
    duplicates: comparison.duplicates.length,
  } : { matched: 0, neisOnly: 0, hwpOnly: 0, manualConfirmed: 0, manualDeleted: 0, unclassified: 0, duplicates: 0 }, [comparison, manualDecisions])
  const classOptions = useMemo(() => comparison
    ? [...new Set(comparison.rows.filter(row => row.grade && row.className).map(row => `${row.grade}-${row.className}`))]
      .sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }))
    : [], [comparison])
  const rosterById = useMemo(() => new Map((roster?.students || []).map(student => [volunteerStudentId(student.studentId), student])), [roster])
  const rosterByName = useMemo(() => {
    const map = new Map<string, SharedStudentRoster['students']>()
    for (const student of roster?.students || []) {
      const key = student.name.replace(/\s+/g, '')
      map.set(key, [...(map.get(key) || []), student])
    }
    return map
  }, [roster])
  const visibleRows = useMemo(() => {
    if (!comparison) return []
    if (selectedClass === 'unclassified') return comparison.unclassified
    return comparison.rows.filter(row => selectedClass === 'all' || `${row.grade}-${row.className}` === selectedClass)
  }, [comparison, selectedClass])
  const comparisonColumns: VirtualizedTableColumn<VolunteerRosterComparisonRow>[] = [
    {
      key: 'status', header: '상태', width: 92, sticky: true,
      render: row => <ComparisonStatusCell row={row} manualDecision={manualDecisions[manualDecisionKey(row)]} />,
    },
    {
      key: 'studentId', header: '학번', width: 72, align: 'center', sticky: true,
      render: row => <span className="font-black">{row.studentId || '-'}</span>,
    },
    {
      key: 'name', header: '이름', width: 82, align: 'center', sticky: true,
      render: row => <span className="truncate font-bold" title={row.displayName}>{row.displayName}</span>,
    },
    { key: 'neisContent', header: '나이스 활동 내용', width: 180, render: row => <ActivitySideValue side={row.neis} field="content" /> },
    { key: 'neisDate', header: '기간', width: 126, align: 'center', render: row => <ActivitySideValue side={row.neis} field="date" /> },
    { key: 'neisHours', header: '시간', width: 64, align: 'center', render: row => <ActivitySideValue side={row.neis} field="hours" /> },
    { key: 'hwpContent', header: '확인서 활동 내용', width: 180, render: row => <ActivitySideValue side={row.hwp} field="content" /> },
    { key: 'hwpDate', header: '기간', width: 126, align: 'center', render: row => <ActivitySideValue side={row.hwp} field="date" /> },
    { key: 'hwpHours', header: '시간', width: 64, align: 'center', render: row => <ActivitySideValue side={row.hwp} field="hours" /> },
    {
      key: 'decision', header: '판정·수정', width: 330,
      render: row => {
        const suggestedName = rosterById.get(row.studentId)?.name || ''
        const sameName = rosterByName.get(row.displayName.replace(/\s+/g, '')) || []
        const suggestedId = sameName.length === 1 ? volunteerStudentId(sameName[0].studentId) : ''
        const decisionKey = manualDecisionKey(row)
        return <ComparisonDecisionCell
          row={row}
          manualDecision={manualDecisions[decisionKey]}
          onManualDecision={decision => setManualDecisions(current => decision
            ? { ...current, [decisionKey]: decision }
            : Object.fromEntries(Object.entries(current).filter(([id]) => id !== decisionKey)))}
          suggestedName={suggestedName}
          suggestedId={suggestedId}
          onCorrect={(studentId, name, correction) => void correctUnclassified(row, studentId, name, correction)}
        />
      },
    },
  ]

  return (
    <div className="space-y-5">
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="1. 나이스 봉사활동 누적 자료" subtitle="반별 XLS data 파일을 계속 추가할 수 있으며, 직접 삭제하기 전까지 이 PC에 누적됩니다.">
          <div className="flex flex-wrap gap-2">
            <ActionButton onClick={importNeis} icon={<Upload size={15} />} disabled={busy}>나이스 XLS data 추가</ActionButton>
            <ActionButton onClick={() => { if (confirm('누적된 나이스 자료를 모두 비울까요? 원래 Excel 파일은 삭제되지 않습니다.')) { setNeisDatasets([]); setComparison(null) } }} icon={<Trash2 size={15} />} danger disabled={!neisDatasets.length}>전체 비우기</ActionButton>
          </div>
          <p className="mt-3 text-sm font-bold">누적: <span className="text-emerald-700 dark:text-emerald-300">{neisDatasets.length}개 파일 · {neisDatasets.reduce((sum, dataset) => sum + dataset.studentCount, 0)}명분 · {neisDatasets.reduce((sum, dataset) => sum + dataset.recordCount, 0)}개 기록</span></p>
          <div className="mt-3 max-h-52 space-y-2 overflow-y-auto">
            {neisDatasets.map(dataset => <div key={dataset.id} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700"><div className="min-w-0 flex-1"><b className="block truncate">{dataset.originalName}</b><small className="font-semibold text-slate-600 dark:text-slate-300">학생 {dataset.studentCount}명 · 기록 {dataset.recordCount}건 · {new Date(dataset.importedAt).toLocaleString('ko-KR')}</small></div><button onClick={() => removeNeis(dataset.id)} className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-bold text-rose-700 dark:border-rose-700 dark:text-rose-300"><Trash2 size={14} className="mr-1 inline" />삭제</button></div>)}
            {!neisDatasets.length && <p className="py-5 text-center text-sm font-bold text-slate-600 dark:text-slate-300">아직 누적한 나이스 파일이 없습니다.</p>}
          </div>
          <p className="mt-3 text-xs font-semibold text-slate-600 dark:text-slate-300">원본 Excel은 복사하지 않고 검증에 필요한 학번·이름·봉사 기록만 이 PC의 앱 저장소에 보관합니다.</p>
        </Panel>
        <Panel title="2. 확인서 HWP·PDF 누적 보관함" subtitle="텍스트 PDF는 글자를 직접 읽고, 스캔 PDF만 포함된 한국어 오프라인 OCR로 처리합니다.">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div className="flex flex-wrap gap-2"><ActionButton onClick={importHwp} icon={<FilePlus2 size={15} />} disabled={busy}>확인서 추가(HWP·PDF)</ActionButton><ActionButton onClick={refresh} icon={<RefreshCw size={15} />}>목록 새로고침</ActionButton></div><button type="button" onClick={() => { setCoordinatorSource(null); setCoordinatorGeneratorOpen(true) }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-black text-white shadow-sm hover:bg-emerald-800"><FilePlus2 size={16} />봉사활동 확인서 생성(담당자용)</button></div>
          <div className="mt-3 rounded-xl border border-blue-300 bg-blue-50 p-3 text-xs font-bold text-blue-950 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-100"><HardDrive size={15} className="mr-1 inline" />앱 전용 로컬 복사본만 보관합니다. 구글시트·학교 공유 서버에는 파일명이나 내용도 보내지 않습니다.</div>
          <p className="mt-3 text-sm font-bold">누적: <span className="text-emerald-700 dark:text-emerald-300">{files.length}개 파일 · {files.reduce((sum, file) => sum + file.formCount, 0)}개 확인서</span></p>
          {importProgress && <div className="mt-3 flex items-start gap-2 rounded-xl border border-sky-300 bg-sky-50 px-3 py-2.5 text-xs font-black leading-relaxed text-sky-950 dark:border-sky-700 dark:bg-sky-950/50 dark:text-sky-100"><RefreshCw size={15} className="mt-0.5 shrink-0 animate-spin" /><span>{importProgress}</span></div>}
        </Panel>
      </div>

      <Panel title="보관된 확인서 목록" subtitle="목록에 있는 모든 파일이 전체 누적 검증 대상입니다.">
        <div className="space-y-2">{files.map(file => <div key={file.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 md:flex-row md:items-center dark:border-slate-700"><div className="min-w-0 flex-1"><div className="flex min-w-0 flex-wrap items-center gap-2"><b className="block truncate">{file.originalName}</b>{file.fileType === 'generated' && <span className="shrink-0 rounded-full bg-violet-100 px-2 py-1 text-[10px] font-black text-violet-900 dark:bg-violet-900/50 dark:text-violet-100">수기 생성한 확인서</span>}</div><small className="font-semibold text-slate-600 dark:text-slate-300">{file.formCount}개 확인서 · {file.fileType === 'pdf' ? `${file.pageCount || file.formCount}쪽 · ${file.analysisMode === 'ocr' ? '오프라인 OCR' : file.analysisMode === 'mixed' ? '텍스트+OCR' : '텍스트 직접 추출'}${file.averageConfidence != null ? ` · 평균 신뢰도 ${file.averageConfidence}%` : ''}` : file.fileType === 'generated' ? '담당자 직접 입력 · OCR 없이 검증' : 'HWP 직접 분석'} · {(file.size / 1024).toFixed(0)}KB</small>{Boolean(file.warnings?.length) && <small className="mt-1 block font-bold text-amber-700 dark:text-amber-300">확인 필요 {file.warnings!.length}건</small>}</div><div className="flex flex-wrap gap-2">{file.fileType === 'pdf' && <button onClick={() => void editOcr(file)} className="rounded-lg border border-amber-400 px-3 py-2 text-xs font-bold text-amber-800 dark:text-amber-200">OCR 결과 확인·수정</button>}{file.fileType === 'generated' ? <button onClick={() => void openGenerated(file)} className="rounded-lg border border-violet-400 px-3 py-2 text-xs font-black text-violet-900 dark:text-violet-100"><FolderOpen size={14} className="mr-1 inline" />내용 보기·수정</button> : <button onClick={() => window.electron.openVolunteerHwp(file.id)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold dark:border-slate-600"><FolderOpen size={14} className="mr-1 inline" />열기</button>}<button onClick={() => remove(file.id)} className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-bold text-rose-700 dark:border-rose-700 dark:text-rose-300"><Trash2 size={14} className="mr-1 inline" />로컬 복사본 삭제</button></div></div>)}</div>
        {!files.length && <p className="py-8 text-center text-sm font-bold text-slate-600 dark:text-slate-300">보관된 확인서가 없습니다. 위의 `확인서 추가(HWP·PDF)`를 눌러 주세요.</p>}
      </Panel>

      {editingFile && <Panel title={`OCR 결과 확인·수정 · ${editingFile.originalName}`} subtitle="서버 학생 명렬과 대조하기 전에 스캔 인식 결과를 확인합니다. 수정 내용은 이 PC의 로컬 복사본에만 저장됩니다.">
        <div className="max-h-[520px] space-y-4 overflow-y-auto pr-2">{editingForms.map((form, formIndex) => <div key={form.formIndex} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700"><div className="grid gap-2 md:grid-cols-3"><label className="text-xs font-bold">활동 내용<input className="input-field mt-1 w-full" value={form.activityContent} onChange={event => setEditingForms(current => current.map((item, index) => index === formIndex ? { ...item, activityContent: event.target.value, activityName: event.target.value } : item))} /></label><label className="text-xs font-bold">활동일<input type="date" className="input-field mt-1 w-full" value={form.startDate} onChange={event => setEditingForms(current => current.map((item, index) => index === formIndex ? { ...item, startDate: event.target.value, endDate: event.target.value } : item))} /></label><div className="flex items-end justify-between gap-2 pb-1"><p className="text-sm font-black">{form.formIndex + 1}쪽 · {form.participants.length}명 인식</p><button type="button" onClick={() => void alignOcrFormWithClassRoster(formIndex)} className="rounded-lg border border-emerald-400 px-3 py-2 text-xs font-black text-emerald-800 dark:text-emerald-200">이 학급 명렬로 자동교정</button></div></div><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[850px] text-sm"><thead><tr className="bg-slate-100 dark:bg-slate-800"><th className="p-2">학번</th><th className="p-2">이름</th><th className="p-2">시간</th><th className="p-2">비고</th><th className="w-[190px] p-2">학교 명렬 맞춤</th></tr></thead><tbody>{form.participants.map((student, studentIndex) => <tr key={`${student.studentId}-${studentIndex}`} className="border-t border-slate-200 dark:border-slate-700"><td className="p-1"><input className="input-field w-full text-center" value={student.studentId} onChange={event => updateOcrStudent(setEditingForms, formIndex, studentIndex, { studentId: event.target.value })} /></td><td className="p-1"><input className="input-field w-full" value={student.name} onChange={event => updateOcrStudent(setEditingForms, formIndex, studentIndex, { name: event.target.value })} /></td><td className="p-1"><input className="input-field w-full text-center" value={student.hours ?? ''} onChange={event => updateOcrStudent(setEditingForms, formIndex, studentIndex, { hours: event.target.value ? Number(event.target.value) : null })} /></td><td className="p-1"><input className="input-field w-full" value={student.remarks} onChange={event => updateOcrStudent(setEditingForms, formIndex, studentIndex, { remarks: event.target.value })} /></td><td className="p-1"><div className="flex justify-center gap-1"><button type="button" onClick={() => void correctOcrStudentWithRoster(formIndex, studentIndex, 'name')} className="rounded-lg border border-emerald-400 px-2 py-1.5 text-[11px] font-black text-emerald-800 dark:text-emerald-200">이름맞추기</button><button type="button" onClick={() => void correctOcrStudentWithRoster(formIndex, studentIndex, 'studentId')} className="rounded-lg border border-blue-400 px-2 py-1.5 text-[11px] font-black text-blue-800 dark:text-blue-200">학번맞추기</button></div></td></tr>)}</tbody></table></div></div>)}</div>
        <div className="mt-4 flex flex-wrap justify-end gap-2"><button onClick={() => void alignOcrNamesWithRoster()} className="rounded-xl border border-blue-400 px-4 py-2 font-bold text-blue-800 dark:text-blue-200">학번 기준 명렬 이름 맞춤</button><button onClick={() => { setEditingFile(null); setEditingForms([]) }} className="rounded-xl border border-slate-300 px-4 py-2 font-bold dark:border-slate-600">취소</button><button onClick={() => void saveOcr()} disabled={busy} className="rounded-xl bg-emerald-600 px-5 py-2 font-black text-white disabled:opacity-50">확인 결과 저장</button></div>
      </Panel>}

      <div className="flex flex-col items-stretch gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:flex-row md:items-center dark:border-slate-700 dark:bg-slate-900">
        <div className="flex-1"><p className="font-black">3. 활동 내용·시간 전체 검증</p><p className="text-sm font-semibold text-slate-600 dark:text-slate-300">학생마다 나이스와 확인서의 봉사활동을 여러 행으로 펼쳐 내용과 시간을 일대일로 맞춥니다. 확인서 학번·이름은 서버 학생 명렬로 검증합니다.</p><div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold"><span className={clsx('rounded-full px-2.5 py-1', roster?.students.length ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100' : 'bg-amber-100 text-amber-950 dark:bg-amber-900/50 dark:text-amber-100')}>서버 학생 명렬: {roster?.students.length ? `${roster.students.length}명 불러옴` : rosterLoading ? '불러오는 중…' : '확인 필요'}</span><button onClick={() => void loadRoster(true)} disabled={rosterLoading} className="rounded-full border border-slate-300 px-2.5 py-1 dark:border-slate-600"><RefreshCw size={12} className={clsx('mr-1 inline', rosterLoading && 'animate-spin')} />명렬 새로고침</button></div></div>
        <button disabled={busy || !files.length || !neisDatasets.length} onClick={verify} className="rounded-xl bg-emerald-600 px-6 py-3 font-black text-white disabled:opacity-50"><FileCheck2 size={18} className="mr-2 inline" />{busy ? '전체 검증 중…' : '누적 자료 전체 검증'}</button>
      </div>

      {message && <p className="rounded-xl bg-slate-100 p-4 text-sm font-bold dark:bg-slate-800">{message}</p>}
      {comparison && <Panel title="검증 결과" subtitle={`학생 ${new Set(comparison.rows.map(row => row.studentId)).size}명 · 활동 비교 ${comparison.rows.length}행 · 확인서 미분류 ${comparison.unclassified.length}행`}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-7"><Summary label="내용·기간·시간 일치" value={`${counts.matched}행`} tone="emerald" /><Summary label="나이스에만 있음" value={`${counts.neisOnly}행`} tone="amber" /><Summary label="확인서에만 있음" value={`${counts.hwpOnly}행`} tone="amber" /><Summary label="수기 확인" value={`${counts.manualConfirmed}행`} tone="emerald" /><Summary label="수기 삭제" value={`${counts.manualDeleted}행`} tone="slate" /><Summary label="미분류" value={`${counts.unclassified}행`} tone={counts.unclassified ? 'rose' : 'emerald'} /><Summary label="중복 자료" value={`${counts.duplicates}건`} tone={counts.duplicates ? 'rose' : 'emerald'} /></div>
        {!counts.neisOnly && !counts.hwpOnly && !counts.unclassified && !counts.duplicates && <div className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-50 p-5 font-black text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100"><CheckCircle2 />모든 활동의 내용과 시간이 누락·중복 없이 정상적으로 일치합니다.</div>}
        <div className="mt-5 flex flex-wrap gap-2"><button onClick={() => setSelectedClass('all')} className={classFilterClass(selectedClass === 'all')}>전체 {comparison.rows.length}행</button>{classOptions.map(className => <button key={className} onClick={() => setSelectedClass(className)} className={classFilterClass(selectedClass === className)}>{className}반 {comparison.rows.filter(row => `${row.grade}-${row.className}` === className).length}행</button>)}<button onClick={() => setSelectedClass('unclassified')} className={classFilterClass(selectedClass === 'unclassified', true)}>미분류 {comparison.unclassified.length}행</button></div>
        {selectedClass === 'unclassified' && <div className="mt-4 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm font-bold text-rose-950 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-100">미분류에는 확인서에 사람이 잘못 입력한 것으로 보이는 학번·이름이 모입니다. 나이스 자료는 신뢰하고 별도의 명렬 검사를 하지 않습니다.</div>}
        <p className="mt-3 text-xs font-semibold text-slate-600 dark:text-slate-300">활동 내용·기간·시간 칸에 마우스를 올리면 원본 파일명과 Excel 행 또는 HWP 내 확인서 위치를 볼 수 있습니다.</p>
        <VirtualizedTable
          items={visibleRows}
          columns={comparisonColumns}
          getRowKey={row => row.id}
          height={620}
          rowHeight={94}
          stickyFirstColumn={false}
          rowClassName={row => comparisonRowTone(row, manualDecisions[manualDecisionKey(row)])}
          className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700"
          ariaLabel="봉사활동 나이스·확인서 검증 결과"
          emptyContent={<p className="text-sm font-bold text-slate-600 dark:text-slate-300">선택한 반의 자료가 없습니다.</p>}
        />
        {comparison.duplicates.length > 0 && <div className="mt-5"><h3 className="font-black text-rose-800 dark:text-rose-200">중복 자료 상세</h3><div className="mt-2 overflow-x-auto rounded-xl border border-rose-200 dark:border-rose-800"><table className="w-full min-w-[850px] text-sm"><thead className="bg-rose-50 dark:bg-rose-950/40"><tr><th className="p-3">자료</th><th className="p-3">학번</th><th className="p-3">이름</th><th className="p-3">중복 횟수</th><th className="p-3 text-left">활동</th></tr></thead><tbody>{comparison.duplicates.map((duplicate, index) => <tr key={`${duplicate.source}-${duplicate.studentId}-${index}`} className="border-t border-rose-200 dark:border-rose-800"><td className="p-3 font-black">{duplicate.source === 'neis' ? '나이스' : '확인서'}</td><td className="p-3 font-bold">{duplicate.studentId}</td><td className="p-3 font-bold">{duplicate.name}</td><td className="p-3 text-center font-black text-rose-700 dark:text-rose-300">{duplicate.count}회</td><td className="cursor-help p-3" title={`원본 파일: ${duplicate.sourceNames.join(', ')}`}><b>{duplicate.activity || '활동명 없음'}</b><small className="ml-2 text-slate-500 dark:text-slate-400">(파일 정보는 마우스를 올려 확인)</small></td></tr>)}</tbody></table></div></div>}
      </Panel>}
      <CoordinatorVolunteerModal source={coordinatorSource} open={coordinatorGeneratorOpen} onClose={() => { setCoordinatorGeneratorOpen(false); setCoordinatorSource(null) }} onApplied={async () => { await refresh(); setComparison(null) }} />
    </div>
  )
}

function comparisonStatus(row: VolunteerRosterComparisonRow, manualDecision?: ManualDecision) {
  const baseStatus = {
    matched: { label: '일치', icon: CheckCircle2, style: 'text-emerald-800 dark:text-emerald-200' },
    'neis-only': { label: '나이스에만', icon: AlertTriangle, style: 'text-amber-800 dark:text-amber-200' },
    'hwp-only': { label: '확인서에만', icon: AlertTriangle, style: 'text-amber-800 dark:text-amber-200' },
    unclassified: { label: '미분류', icon: XCircle, style: 'text-rose-800 dark:text-rose-200' },
  }[row.status]
  return manualDecision === 'confirmed'
    ? { label: '수기 확인', icon: CheckCircle2, style: 'text-emerald-800 dark:text-emerald-200' }
    : manualDecision === 'deleted'
      ? { label: '수기 삭제', icon: Trash2, style: 'text-slate-700 dark:text-slate-200' }
      : baseStatus
}

function comparisonRowTone(row: VolunteerRosterComparisonRow, manualDecision?: ManualDecision) {
  return manualDecision === 'confirmed'
    ? 'bg-emerald-100/80 dark:bg-emerald-950/35'
    : manualDecision === 'deleted'
      ? 'bg-slate-200/90 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300'
      : row.status === 'matched'
        ? 'bg-emerald-50/40 dark:bg-emerald-950/10'
        : row.status === 'unclassified'
          ? 'bg-rose-50/50 dark:bg-rose-950/20'
          : 'bg-amber-50/30 dark:bg-amber-950/10'
}

function ComparisonStatusCell({ row, manualDecision }: { row: VolunteerRosterComparisonRow; manualDecision?: ManualDecision }) {
  const status = comparisonStatus(row, manualDecision)
  const Icon = status.icon
  return <span className={clsx('whitespace-nowrap text-xs font-black', status.style)}><Icon size={13} className="mr-1 inline" />{status.label}</span>
}

function ComparisonDecisionCell({ row, manualDecision, onManualDecision, suggestedName, suggestedId, onCorrect }: {
  row: VolunteerRosterComparisonRow
  manualDecision?: ManualDecision
  onManualDecision?: (decision?: ManualDecision) => void
  suggestedName?: string
  suggestedId?: string
  onCorrect?: (studentId: string, name: string, correction: string) => void
}) {
  const [manual, setManual] = useState(false)
  const [manualId, setManualId] = useState(row.studentId)
  const [manualName, setManualName] = useState(row.displayName === '(이름 없음)' ? '' : row.displayName)
  return <div className="w-full text-xs font-semibold"><p className="line-clamp-2 leading-4" title={row.message}>{manualDecision === 'confirmed' ? '나이스 기록을 수기로 확인했습니다. 원본 자료는 변경하지 않았습니다.' : manualDecision === 'deleted' ? '확인서 기록을 검증 목록에서 수기 삭제 처리했습니다. 원본 자료는 변경하지 않았습니다.' : row.message}</p>{!manualDecision && row.status === 'neis-only' && <button type="button" onClick={() => onManualDecision?.('confirmed')} className="mt-1.5 rounded border border-emerald-500 bg-emerald-50 px-2 py-1 text-[10px] font-black text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">수기 확인</button>}{!manualDecision && row.status === 'hwp-only' && <button type="button" onClick={() => onManualDecision?.('deleted')} className="mt-1.5 rounded border border-slate-500 bg-slate-100 px-2 py-1 text-[10px] font-black text-slate-900 dark:bg-slate-800 dark:text-slate-100">수기 삭제</button>}{manualDecision && <button type="button" onClick={() => onManualDecision?.()} className="mt-1.5 rounded border border-blue-400 bg-white px-2 py-1 text-[10px] font-black text-blue-900 no-underline dark:bg-slate-900 dark:text-blue-100">되돌리기</button>}{row.status === 'unclassified' && onCorrect && <div className="mt-1.5 flex flex-wrap gap-1">{suggestedId && <button type="button" onClick={() => onCorrect(suggestedId, row.displayName, '학번 맞춤')} className="rounded border border-sky-400 px-1.5 py-1 text-[10px] font-black text-sky-800 dark:text-sky-200">학번맞추기</button>}{suggestedName && <button type="button" onClick={() => onCorrect(row.studentId, suggestedName, '이름 맞춤')} className="rounded border border-emerald-400 px-1.5 py-1 text-[10px] font-black text-emerald-800 dark:text-emerald-200">이름맞추기</button>}<button type="button" onClick={() => setManual(value => !value)} className="rounded border border-amber-400 px-1.5 py-1 text-[10px] font-black text-amber-800 dark:text-amber-200">수기수정</button></div>}{manual && <div className="mt-1.5 grid grid-cols-[72px_1fr_auto] gap-1"><input inputMode="numeric" maxLength={5} value={manualId} onChange={event => setManualId(event.target.value.replace(/\D/g, '').slice(0, 5))} placeholder="학번" className="min-w-0 px-1 py-1 text-[10px]" /><input value={manualName} onChange={event => setManualName(event.target.value)} placeholder="이름" className="min-w-0 px-1 py-1 text-[10px]" /><button type="button" onClick={() => onCorrect?.(manualId, manualName, '직접 입력')} className="rounded bg-amber-500 px-1.5 py-1 text-[10px] font-black text-slate-950">적용</button></div>}</div>
}

function ActivitySideValue({ side, field }: { side: VolunteerRosterComparisonRow['neis']; field: 'content' | 'date' | 'hours' }) {
  if (!side) return <span className="font-bold text-slate-500 dark:text-slate-400">{field === 'content' ? '기록 없음' : '-'}</span>
  const date = [side.startDate, side.endDate].filter(Boolean).join(' ~ ')
  const sourceTooltip = [`원본 파일: ${side.sourceName}`, side.sourceLocation && `원본 위치: ${side.sourceLocation}`].filter(Boolean).join('\n')
  if (field === 'date') return <span className="cursor-help truncate font-semibold" title={`${date || '기간 미입력'}\n${sourceTooltip}`}>{date || '-'}</span>
  if (field === 'hours') return <span className="cursor-help whitespace-nowrap font-black text-blue-900 dark:text-blue-200" title={sourceTooltip}>{side.hours == null ? '미입력' : `${side.hours}시간`}</span>
  return <span className="flex min-w-0 cursor-help items-center gap-1" title={sourceTooltip}><span className="truncate font-black">{side.content || '활동 내용 없음'}</span>{side.duplicateCount > 1 && <span className="shrink-0 rounded-full bg-rose-100 px-1 py-0.5 text-[9px] font-black text-rose-800 dark:bg-rose-900/50 dark:text-rose-100">{side.duplicateCount}회</span>}</span>
}

function loadNeisDatasets(): StoredVolunteerNeisDataset[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(NEIS_DATASETS_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(dataset => dataset && typeof dataset.id === 'string' && Array.isArray(dataset.records))
  } catch { return [] }
}

function loadManualDecisions(): Record<string, ManualDecision> {
  try {
    const parsed = JSON.parse(localStorage.getItem(MANUAL_DECISIONS_KEY) || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => value === 'confirmed' || value === 'deleted')) as Record<string, ManualDecision>
  } catch { return {} }
}

function manualDecisionKey(row: VolunteerRosterComparisonRow) {
  const sideKey = (side: VolunteerRosterComparisonRow['neis']) => side
    ? [side.content, side.startDate, side.endDate, side.hours ?? '', side.sourceName, side.sourceLocation].join('|')
    : '-'
  return `${row.id}::${sideKey(row.neis)}::${sideKey(row.hwp)}`
}

async function hashBytes(bytes: number[]) {
  const buffer = new Uint8Array(bytes)
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('')
}

function fileNameFromPath(path: string) {
  return path.split(/[\\/]/).at(-1) || '나이스 봉사활동 자료.xls'
}

function classFilterClass(active: boolean, danger = false) {
  return clsx('rounded-full border px-3 py-1.5 text-sm font-black', active ? danger ? 'border-rose-700 bg-rose-700 text-white dark:border-rose-300 dark:bg-rose-300 dark:text-slate-950' : 'border-emerald-700 bg-emerald-700 text-white dark:border-emerald-300 dark:bg-emerald-300 dark:text-slate-950' : danger ? 'border-rose-300 bg-white text-rose-800 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200' : 'border-slate-300 bg-white text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100')
}

function updateOcrStudent(
  setForms: React.Dispatch<React.SetStateAction<ParsedVolunteerForm[]>>,
  formIndex: number,
  studentIndex: number,
  patch: Partial<ParsedVolunteerParticipant>,
) {
  setForms(current => current.map((form, currentFormIndex) => currentFormIndex === formIndex ? {
    ...form,
    participants: form.participants.map((student, currentStudentIndex) => currentStudentIndex === studentIndex ? { ...student, ...patch } : student),
  } : form))
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900"><h2 className="text-lg font-black">{title}</h2>{subtitle && <p className="mb-4 mt-1 text-sm font-semibold text-slate-600 dark:text-slate-300">{subtitle}</p>}{children}</section>
}
function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) { return <label className={clsx('block text-sm font-bold', wide && 'md:col-span-2')}><span className="mb-1.5 block">{label}</span>{children}</label> }
function TabButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) { return <button onClick={onClick} className={clsx('flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black', active ? 'bg-emerald-600 text-white' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800')}>{icon}{label}</button> }
function ActionButton({ onClick, icon, children, danger, disabled }: { onClick: () => void; icon: React.ReactNode; children: React.ReactNode; danger?: boolean; disabled?: boolean }) { return <button disabled={disabled} onClick={onClick} className={clsx('inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-bold disabled:opacity-50', danger ? 'border-rose-300 text-rose-700 dark:border-rose-700 dark:text-rose-300' : 'border-slate-300 text-slate-800 dark:border-slate-600 dark:text-slate-100')}>{icon}{children}</button> }
function Summary({ label, value, tone = 'slate' }: { label: string; value: string; tone?: 'slate' | 'rose' | 'amber' | 'emerald' }) { const styles = { slate: 'bg-slate-100 dark:bg-slate-800', rose: 'bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100', amber: 'bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100', emerald: 'bg-emerald-50 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100' }; return <div className={clsx('rounded-xl p-3', styles[tone])}><p className="text-xs font-bold opacity-75">{label}</p><p className="mt-1 text-lg font-black">{value}</p></div> }
import { withOptionalTool } from '../services/optionalToolRequest'
