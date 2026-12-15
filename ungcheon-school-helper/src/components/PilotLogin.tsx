import { FormEvent, useEffect, useState } from 'react'
import { Clock3, LogIn, ShieldCheck, UserRound } from 'lucide-react'
import { useAuthStore } from '../stores/authStore'
import schoolLogo from '../assets/ungcheon-logo.png'

export default function PilotLogin() {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const login = useAuthStore(state => state.login)
  const loading = useAuthStore(state => state.loading)
  const error = useAuthStore(state => state.error)

  const auth = useAuthStore()
  const [hint,setHint] = useState<Awaited<ReturnType<typeof window.preview.loginHint>>>(null)
  const [testAccount, setTestAccount] = useState('')
  useEffect(() => { void window.preview.loginHint().then(setHint) }, [])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    await login(name, password)
    setPassword('')
  }

  return (
    <main className="uc-login grid flex-1 place-items-center p-5">
      <section className="w-full max-w-md rounded-3xl border border-amber-400/20 bg-surface-900 p-8 shadow-2xl">
        <div className="mx-auto mb-5 h-20 w-20 rounded-2xl bg-white p-2 shadow-lg">
          <img src={schoolLogo} alt="웅천고등학교" className="h-full w-full object-contain" />
        </div>
        <div className="text-center">
          <h1 className="text-2xl font-black text-white">웅천고 업무도우미</h1>
          <p className="mt-2 text-sm text-slate-400">교직원 명렬에 등록된 본인 이름을 직접 입력하세요.</p>
        </div>
        {hint && <div className="mt-4 rounded-xl bg-amber-50 p-3 space-y-2"><strong>통합 시험판 · 가상 자료</strong>
          <p className="text-sm">모바일 시험 계정 {hint.name} · {hint.password}</p>
          <label className="block text-sm font-semibold">시험 계정
            <select className="input-field mt-1 w-full" value={testAccount || hint.name} onChange={event => setTestAccount(event.target.value)}>
              {hint.accounts.map(account => <option key={account}>{account}</option>)}
            </select>
          </label>
          <button className="btn-secondary" onClick={() => void login(testAccount || hint.name,hint.password)}>시험 계정으로 로그인</button>
          <button className="btn-ghost" onClick={() => void window.preview.mobile()}>모바일 시험 화면 열기</button></div>}
        {auth.retryRequired && <div className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-950" role="status">
          <p>이전 로그인 상태를 확인하지 못했습니다. 아래에서 이름과 공통 비밀번호로 바로 로그인할 수 있습니다.</p>
          <button className="btn-ghost mt-2" disabled={loading} onClick={() => void auth.bootstrap()}>이전 로그인 다시 확인</button>
          <button className="btn-ghost mt-2" disabled={loading} onClick={() => void auth.logout()}>로그아웃</button>
        </div>}
        <form onSubmit={submit} className="mt-7 space-y-4">
          <label className="block">
            <span className="field-label flex items-center gap-1.5"><UserRound size={13} />이름</span>
            <input autoFocus autoComplete="name" value={name} onChange={event => setName(event.target.value)} className="input-field mt-1.5 w-full text-base" placeholder="예: 홍길동" maxLength={20} />
          </label>
          <label className="block"><span className="field-label">공통 비밀번호</span><input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} className="input-field mt-1.5 w-full" placeholder="비밀번호" maxLength={100} /></label>
          <p className="text-xs text-amber-700">학교에서 안내한 공통 비밀번호를 입력해 주세요.</p>
          {error && <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
          <button disabled={loading || !name.trim() || !password} className="btn-primary flex w-full items-center justify-center gap-2 py-3 disabled:opacity-50"><LogIn size={16} />{loading ? '확인 중...' : '로그인'}</button>
        </form>
        <div className="mt-5 space-y-2 rounded-2xl border border-white/5 bg-white/[0.025] p-4 text-[11px] text-slate-400">
          <p className="flex items-center gap-2 text-amber-700"><ShieldCheck size={14} />교장·교감 보호 메뉴도 추가 인증 후 최대 15일간 유지됩니다.</p>
          <p className="flex items-center gap-2"><Clock3 size={14} />한 번 로그인하면 이 PC에서 15일(360시간) 동안 유지됩니다.</p>
        </div>
      </section>
    </main>
  )
}
