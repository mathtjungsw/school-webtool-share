import { useNoticeStore } from '../stores/noticeStore'
import { acceptChangeNavigation, acceptTaskNavigation } from '../services/taskNavigation'
import { isMigrationLab } from '../config/migrationLabs'
import { Component, type ReactNode, lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { KeyRound, ShieldCheck, X } from 'lucide-react'
import TitleBar from './TitleBar'
import UpdateStatus from './UpdateStatus'
import Sidebar from './Sidebar'
import LogPanel from './LogPanel'
import WorkAssistantSearch from './WorkAssistantSearch'
import Dashboard from '../pages/Dashboard'
import { useAppStore } from '../stores/appStore'
import { useAdminStore } from '../stores/adminStore'
import { executiveRoleForName, useAuthStore } from '../stores/authStore'
import { availableMenus, menuGroupId } from '../services/navigationPreferences'
import { useNavigationPreferences } from '../services/useNavigationPreferences'

const NeisPage = lazy(() => import('../pages/NeisPage'))
const CalendarPage = lazy(() => import('../pages/CalendarPage'))
const SettingsPage = lazy(() => import('../pages/UngcheonSettingsPage'))
const HelpPage = lazy(() => import('../pages/UngcheonHelpPage'))
const SchoolHubPage = lazy(() => import('../pages/SchoolHubPage'))
const FeatureRequestsPage = lazy(() => import('../pages/FeatureRequestsPage'))
const TimetableSwapPage = lazy(() => import('../pages/TimetableSwapPage'))
const StudentTimetablePage = lazy(() => import('../pages/StudentTimetablePage'))
function FileTools({initial}: {initial:string}) {
  const [tool,setTool] = useState(initial)
  const [opened,setOpened] = useState([initial])
  const choices = [['excel','엑셀 정리'],['pdf','PDF 글자 추출'],['parser','파일 내용·구조 확인']]
  return <section><nav className="p-3 flex gap-2" aria-label="파일 처리 도구">{choices.map(([key,label])=><button key={key} className={tool===key?'btn-primary':'btn-secondary'} onClick={()=>{setTool(key);setOpened(previous=>previous.includes(key)?previous:[...previous,key])}}>{label}</button>)}</nav>
    {opened.includes('excel') && <div hidden={tool!=='excel'}><ExcelProcessorPage/></div>}
    {opened.includes('pdf') && <div hidden={tool!=='pdf'}><PdfExtractorPage/></div>}
    {opened.includes('parser') && <div hidden={tool!=='parser'}><FileParserPage/></div>}
  </section>
}
const ExcelProcessorPage = lazy(() => import('../pages/ExcelProcessorPage'))
const RecommendedSubjectsPage = lazy(() => import('../pages/RecommendedSubjectsPage'))
const PayrollPage = lazy(() => import('../pages/PayrollPage'))
const AfterSchoolCheckerPage = lazy(() => import('../pages/AfterSchoolCheckerPage'))
const InsaAnalysisPage = lazy(() => import('../pages/InsaAnalysisPage'))
const CurriculumPage = lazy(() => import('../pages/CurriculumPage'))
const PhotoLedgerPage = lazy(() => import('../pages/PhotoLedgerPage'))
const StudentRecordPage = lazy(() => import('../pages/StudentRecordPage'))
const AttendancePage = lazy(() => import('../pages/AttendancePage'))
const SchoolCommitteesPage = lazy(() => import('../pages/SchoolCommitteesPage'))
const PdfExtractorPage = lazy(() => import('../pages/PdfExtractorPage'))
const FileParserPage = lazy(() => import('../pages/FileParserPage'))
const NotifierPage = lazy(() => import('../pages/NotifierPage'))
const OperationsNotificationsPage = lazy(() => import('../features/futureOperations/OperationsNotificationsPage'))
const StaffTasksPage = lazy(() => import('../pages/StaffTasksPage'))
const StaffRosterPage = lazy(() =>
  import('../pages/StaffTasksPage').then(module => ({ default: module.StaffRosterPage })),
)
const AttendancePrintPage = lazy(() => import('../pages/AttendancePrintPage'))
const GradePreviewPage = lazy(() => import('../pages/GradePreviewPage'))
const EstimatedSplitScorePage = lazy(() => import('../pages/EstimatedSplitScorePage'))
const FormCenterPage = lazy(() => import('../pages/FormCenterPage'))
const TeacherToolsPage = lazy(() => import('../pages/TeacherToolsPage'))
const TeacherTransferScorePage = lazy(() => import('../pages/TeacherTransferScorePage'))
const StudentLookupPage = lazy(() => import('../pages/StudentLookupPage'))
const StudentLocatorPage = lazy(() => import('../pages/StudentLocatorPage'))
const SchoolInfoEvaluationPage = lazy(() => import('../pages/SchoolInfoEvaluationPage'))
const StudentIdentityAuditPage = lazy(() => import('../pages/StudentIdentityAuditPage'))
const SubjectRemarksPrintPage = lazy(() => import('../pages/SubjectRemarksPrintPage'))
const AdminCenterPage = lazy(() => import('../pages/AdminCenterPage'))
const VolunteerWorkPage = lazy(() => import('../pages/VolunteerWorkPage'))
const RecordPrivacyBlindPage = lazy(() => import('../pages/RecordPrivacyBlindPage'))
const AuditEvidenceCenterPage = lazy(() => import('../pages/AuditEvidenceCenterPage'))
const ExecutiveCurrentClassesPage = lazy(() => import('../pages/ExecutiveSchedulePage'))
const ExecutiveTeacherSchedulePage = lazy(() => import('../pages/ExecutiveSchedulePage').then(module => ({ default: module.ExecutiveTeacherSchedulePage })))
// 시험 기능은 번들에 포함해 검증하되 사이드바·검색 메뉴에는 노출하지 않습니다.
const FutureOperationsPage = lazy(() => import('../features/futureOperations/FutureOperationsPage'))

const ExternalTool = lazy(() => import('../pages/ExternalToolPage'))
const AdmissionsResourcePage = lazy(() => import('../pages/AdmissionsResourcePage'))
const FeatureCatalogPage = lazy(() => import('../pages/FeatureCatalogPage'))
const PrivateSurface = lazy(() => import('../pages/ExternalToolPage').then(m => ({ default: m.FeatureSurface })))
const MigrationLabPage = lazy(() => import('../pages/MigrationLabPage'))
const RecommendedBooks = lazy(() => import('../pages/RecommendedBooksPage'))
const PAGES: Record<string, React.ComponentType> = {
  mandatory_training: () => <ExternalTool kind="mandatory_training" />,
  saenggibu_generator: () => <ExternalTool kind="saenggibu_generator" />,
  university_webzines: () => <ExternalTool kind="university_webzines" />,
  admission_results: () => <AdmissionsResourcePage kind="admission_results" />,
  gyeongnam_curriculum: () => <AdmissionsResourcePage kind="gyeongnam_curriculum" />,
  performance_assessment_guide: () => <AdmissionsResourcePage kind="performance_assessment_guide" />,
  average_grade_calculator: () => <div className="flex h-full flex-col"><PrivateSurface id="average_grade_calculator" /></div>,
  admission_success_cases: () => <div className="flex h-full flex-col"><PrivateSurface id="admission_success_cases" /></div>,
  university_recommended_books: RecommendedBooks,
  neis: NeisPage,
  calendar: CalendarPage,
  settings: SettingsPage,
  help: HelpPage,
  school_hub: SchoolHubPage,
  feature_requests: FeatureRequestsPage,
  timetable_swap: TimetableSwapPage,
  student_timetable: StudentTimetablePage,
  excel_processor: () => <FileTools initial="excel" />,
  recommended_subjects: RecommendedSubjectsPage,
  payroll: PayrollPage,
  afterschool_checker: AfterSchoolCheckerPage,
  insa_analysis: InsaAnalysisPage,
  curriculum: CurriculumPage,
  photo_ledger: PhotoLedgerPage,
  student_record: StudentRecordPage,
  attendance: AttendancePage,
  committees: SchoolCommitteesPage,
  pdf_extractor: () => <FileTools initial="pdf" />,
  file_parser: () => <FileTools initial="parser" />,
  notifier: OperationsNotificationsPage,
  operations_notifications: OperationsNotificationsPage,
  staff_tasks: StaffTasksPage,
  staff_roster: StaffRosterPage,
  attendance_print: AttendancePrintPage,
  grade_preview: GradePreviewPage,
  estimated_split_score: EstimatedSplitScorePage,
  form_center: FormCenterPage,
  teacher_tools: TeacherToolsPage,
  transfer_score: TeacherTransferScorePage,
  student_lookup: StudentLookupPage,
  student_locator: StudentLocatorPage,
  schoolinfo_evaluation: SchoolInfoEvaluationPage,
  student_identity_audit: StudentIdentityAuditPage,
  subject_remarks_print: SubjectRemarksPrintPage,
  admin_center: AdminCenterPage,
  volunteer_work: VolunteerWorkPage,
  record_privacy_blind: RecordPrivacyBlindPage,
  audit_evidence: AuditEvidenceCenterPage,
  executive_live_classes: ExecutiveCurrentClassesPage,
  executive_teacher_schedule: ExecutiveTeacherSchedulePage,
  future_operations: FutureOperationsPage,
}

const MAX_HISTORY = 40
class ToolErrorBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state = {failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed ? <section role="alert" className="card m-6 p-5"><h2 className="font-bold">작업을 열 수 없습니다</h2><p className="my-2">이 PC의 로그인과 저장 자료를 확인해 주세요.</p><button className="btn-secondary" onClick={()=>this.setState({failed:false})}>다시 열기</button></section> : this.props.children}
}
const INITIAL_PAGE = 'dashboard'

function AttendanceLabFrame({ url }: { url: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const origin = new URL(url).origin
    let mounted = true
    const grantAccess = async (event: MessageEvent) => {
      const target = frame.current?.contentWindow
      if (!target || event.origin !== origin || event.source !== target) return
      if (event.data?.type === 'ungcheon-attendance-ready') {
        const ticket = origin.startsWith('https:') ? 'desktop' : await window.preview.attendanceLabAccess().catch(() => '')
        if (mounted && frame.current?.contentWindow === target) target.postMessage({ type: 'ungcheon-attendance-session', ticket }, origin)
      }
      if (origin === 'https://ungcheon-school-helper-mobile.web.app' && event.data?.type === 'ungcheon-attendance-request') {
        const { id, action, payload } = event.data
        if (typeof id !== 'string' || !/^[\w-]{1,60}$/.test(id) || typeof action !== 'string') return
        const executiveToken = useAuthStore.getState().executiveAccessToken
        const response = await window.preview.attendanceLabRequest(action, { ...payload, executiveToken })
          .then(data => ({ data })).catch(error => ({ error: String(error.message || error).replace(/^Error invoking remote method .*?: (?:Error: )?/, '') }))
        if (mounted && frame.current?.contentWindow === target) target.postMessage({ type: 'ungcheon-attendance-response', id, ...response }, origin)
      }
    }
    window.addEventListener('message', grantAccess)
    return () => { mounted = false; window.removeEventListener('message', grantAccess) }
  }, [url])
  const sandbox = new URL(url).origin === 'https://ungcheon-school-helper-mobile.web.app'
    ? 'allow-scripts allow-same-origin allow-forms allow-downloads'
    : 'allow-scripts allow-same-origin allow-forms'
  return <iframe ref={frame} src={url} title="웅천고 도우미 실험실" sandbox={sandbox} className="block h-full w-full border-0" />
}

export default function Layout() {
  // 앱을 새로 실행하거나 로그인 세션이 시작될 때는 이전 화면과 관계없이 대시보드에서 시작한다.
  const [history, setHistory] = useState([INITIAL_PAGE])
  const [labVisit, setLabVisit] = useState(0)
  const [historyIndex, setHistoryIndex] = useState(0)
  const [logOpen, setLogOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [attendanceLabUrl, setAttendanceLabUrl] = useState('')
  const [requestedExecutivePage, setRequestedExecutivePage] = useState('')
  const [executivePassword, setExecutivePassword] = useState('')
  const page = history[historyIndex]
  const logs = useAppStore(state => state.logs)
  const isAdmin = useAdminStore(state => state.isAdmin)
  const executiveRole = useAuthStore(state => state.executiveRole)
  const teacherName = useAuthStore(state => state.teacherName)
  const unlockExecutive = useAuthStore(state => state.unlockExecutive)
  const authLoading = useAuthStore(state => state.loading)
  const authError = useAuthStore(state => state.error)
  const executiveIdentityRole = executiveRoleForName(teacherName)
  const navigation = useNavigationPreferences()
  const menuItems = useMemo(() => availableMenus(navigation.order, navigation.hidden, navigation.shortcuts, isAdmin, !!executiveIdentityRole),
    [navigation.order, navigation.hidden, navigation.shortcuts, isAdmin, executiveIdentityRole])
  const shortcuts = navigation.shortcuts.flatMap(id => menuItems.filter(item => item.id === id))
    .filter((item,index,all)=>item.id!=='notifier' && item.id!=='operations_notifications' ||
      all.findIndex(other=>menuGroupId(other.id)===menuGroupId(item.id))===index)
  const catalogMode = page === 'feature_catalog' ? 'catalog' : page === 'feature_overview' ? 'overview' : null
  const viewKey = catalogMode ? 'feature_directory' : isMigrationLab(page) ? page + '-' + labVisit : page
  const logErrorCount = logs.filter(log => log.level === 'error').length
  const Page = PAGES[page]

  useEffect(() => {
    void window.preview?.attendanceLab().then(setAttendanceLabUrl).catch(() => setAttendanceLabUrl(''))
  }, [])

  const navigate = (target: string) => {
    let id = acceptChangeNavigation(acceptTaskNavigation(target))
    if (id === 'ungcheon_library') id = 'school_seoga'
    if (id.startsWith('dashboard?notice=')) {
      const noticeId = Number(new URLSearchParams(id.slice(id.indexOf('?') + 1)).get('notice'))
      if (Number.isFinite(noticeId)) useNoticeStore.getState().openNotice(noticeId)
      id = 'dashboard'
    }
    if (id === 'admin_center' && !isAdmin) return
    if (id === 'attendance_lab' && !attendanceLabUrl) return
    if (id === 'mini_widget') { void window.electron?.showWidget(); return }
    if (id.startsWith('executive_') && !executiveIdentityRole) return
    if ((id.startsWith('executive_') || id === 'attendance_lab' && attendanceLabUrl.startsWith('https:') && executiveIdentityRole) && !executiveRole) {
      useAuthStore.setState({ error: '' })
      setRequestedExecutivePage(id)
      setExecutivePassword('')
      return
    }
    if (id === page) { if (isMigrationLab(id)) setLabVisit(v => v + 1); if (id === 'admission_success_cases') void window.preview.view({ action: 'leave' }).then(() => window.dispatchEvent(new Event('feature:refresh'))); return }
    const next = [...history.slice(0, historyIndex + 1), id].slice(-MAX_HISTORY)
    setHistory(next)
    setHistoryIndex(next.length - 1)
  }

  const submitExecutiveUnlock = async (event: FormEvent) => {
    event.preventDefault()
    const target = requestedExecutivePage
    if (!target || !await unlockExecutive(executivePassword)) return
    setRequestedExecutivePage('')
    setExecutivePassword('')
    const next = [...history.slice(0, historyIndex + 1), target].slice(-MAX_HISTORY)
    setHistory(next)
    setHistoryIndex(next.length - 1)
  }

  const closeExecutiveUnlock = () => {
    useAuthStore.setState({ error: '' })
    setRequestedExecutivePage('')
    setExecutivePassword('')
  }

  useEffect(() => {
    if (!isAdmin && page === 'admin_center') {
      setHistory([INITIAL_PAGE])
      setHistoryIndex(0)
    }
  }, [isAdmin, page])

  useEffect(() => {
    if (!executiveRole && (page.startsWith('executive_') || page === 'attendance_lab' && attendanceLabUrl.startsWith('https:') && executiveIdentityRole)) {
      setHistory([INITIAL_PAGE])
      setHistoryIndex(0)
    }
  }, [attendanceLabUrl, executiveIdentityRole, executiveRole, page])

  useEffect(() => {
    const openAssistant = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setAssistantOpen(true)
      }
    }
    window.addEventListener('keydown', openAssistant)
    return () => window.removeEventListener('keydown', openAssistant)
  }, [])

  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const pageId = (event as CustomEvent<string>).detail
      if (pageId) navigate(pageId)
    }
    window.addEventListener('app:navigate', handleNavigate)
    return () => window.removeEventListener('app:navigate', handleNavigate)
  })

  useEffect(() => window.electron?.onNavigateRequest(pageId => {
    if (pageId) window.dispatchEvent(new CustomEvent('app:navigate', { detail: pageId }))
  }), [])

  return (
    <div data-active-page={page} className="app-shell h-screen bg-surface-900 flex flex-col overflow-hidden">
      <OptionalToolPrompt key={page}/>
      <TitleBar
        currentPage={page}
        onNavigate={navigate}
        onGoBack={() => historyIndex > 0 && setHistoryIndex(index => index - 1)}
        canGoBack={historyIndex > 0}
        onOpenLog={() => setLogOpen(open => !open)}
        onOpenAssistant={() => setAssistantOpen(true)}
        logErrorCount={logErrorCount}
      />
      <div className="max-h-[45vh] shrink-0 overflow-y-auto empty:hidden"><UpdateStatus /></div>
      <div className="flex flex-1 min-h-0">
        <Sidebar
          currentPage={page}
          shortcuts={shortcuts}
          attendanceLabEnabled={Boolean(attendanceLabUrl)}
          onNavigate={navigate}
          onOpenLog={() => setLogOpen(open => !open)}
          logErrorCount={logErrorCount}
        />
        <main className="app-main-surface flex-1 relative overflow-hidden">
          {isMigrationLab(page) ? <div className="absolute inset-0 overflow-y-auto" key={viewKey}>
            <ToolErrorBoundary><Suspense fallback={<p className="p-5">이용 안내를 여는 중입니다…</p>}>
              <MigrationLabPage id={page} />
            </Suspense></ToolErrorBoundary>
          </div> : page === 'attendance_lab' && attendanceLabUrl ? <AttendanceLabFrame url={attendanceLabUrl} /> : <AnimatePresence mode="wait">
            <motion.div
              key={viewKey}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.13 }}
              className="absolute inset-0 overflow-y-auto"
            >
              <ToolErrorBoundary key={viewKey}><Suspense fallback={<div className="h-full grid place-items-center text-sm text-slate-500">불러오는 중...</div>}>
                {catalogMode ? (
                  <FeatureCatalogPage mode={catalogMode} items={menuItems} shortcuts={navigation.shortcuts} canEdit={navigation.ready}
                    onNavigate={navigate} onToggleShortcut={navigation.toggleShortcut} onHide={navigation.hideMenu} />
                ) : Page ? <Page /> : (
                  <Dashboard onNavigate={navigate} shortcuts={shortcuts}
                    onToggleShortcut={navigation.toggleShortcut} onReorderShortcuts={navigation.reorderShortcuts} />
                )}
              </Suspense></ToolErrorBoundary>
            </motion.div>
          </AnimatePresence>}
          {navigation.error && <p role="alert" className="absolute bottom-3 right-3 z-20 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{navigation.error}</p>}
        </main>
      </div>
      <LogPanel open={logOpen} onClose={() => setLogOpen(false)} />
      <WorkAssistantSearch open={assistantOpen} attendanceLabEnabled={Boolean(attendanceLabUrl)} onClose={() => setAssistantOpen(false)} onNavigate={navigate} />
      {requestedExecutivePage && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-5" role="presentation" onMouseDown={closeExecutiveUnlock}>
        <form onSubmit={submitExecutiveUnlock} onMouseDown={event => event.stopPropagation()} className="w-full max-w-sm rounded-3xl border border-emerald-200 bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="executive-unlock-title">
          <div className="flex items-start justify-between gap-4"><div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-2xl bg-emerald-100 text-emerald-800"><ShieldCheck size={21} /></span><div><p className="text-[11px] font-black text-emerald-700">보호 메뉴 추가 인증</p><h2 id="executive-unlock-title" className="text-lg font-black text-slate-950">{executiveIdentityRole === 'principal' ? '교장메뉴' : '교감메뉴'} 열기</h2></div></div><button type="button" aria-label="닫기" onClick={closeExecutiveUnlock} className="rounded-xl p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button></div>
          <p className="mt-4 text-sm font-semibold leading-6 text-slate-600">일반 로그인은 유지됩니다. 보호 메뉴를 사용하는 현재 프로그램 창에서만 추가 비밀번호를 확인합니다.</p>
          <label className="mt-5 block"><span className="field-label flex items-center gap-1.5"><KeyRound size={13} />추가 비밀번호</span><input autoFocus type="password" autoComplete="current-password" value={executivePassword} onChange={event => setExecutivePassword(event.target.value)} className="input-field mt-1.5 w-full" placeholder="추가 비밀번호" maxLength={30} /></label>
          {authError && <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800" role="alert">{authError}</p>}
          <button type="submit" disabled={authLoading || !executivePassword} className="btn-primary mt-5 w-full justify-center disabled:opacity-50">{authLoading ? '확인 중…' : '보호 메뉴 열기'}</button>
        </form>
      </div>}
    </div>
  )
}
import { OptionalToolPrompt } from './OptionalTools'
