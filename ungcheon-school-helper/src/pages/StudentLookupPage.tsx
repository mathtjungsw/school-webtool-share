import { UserRoundSearch } from 'lucide-react'
import SchoolDataStatus from '../components/SchoolDataStatus'
import StudentLookup from '../components/StudentLookup'

export default function StudentLookupPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <header>
        <h1 className="page-title flex items-center gap-2"><UserRoundSearch size={24} />학번·이름 검색기</h1>
        <p className="page-subtitle">학번으로 이름을, 이름으로 학번을 찾습니다. 여러 명을 한 번에 검색할 수 있습니다.</p>
      </header>
      <SchoolDataStatus resources={['studentRoster']} />
      <StudentLookup />
    </div>
  )
}
