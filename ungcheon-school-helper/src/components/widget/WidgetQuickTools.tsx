import { lazy, Suspense, useState } from 'react'
import { WidgetModuleHeader, WidgetModuleBody } from './WidgetModuleDisclosure'
import {
  Check,
  Copy,
  Download,
  QrCode,
  Sparkles,
  UsersRound,
} from 'lucide-react'
const StudentLookup = lazy(() => import('../StudentLookup'))

export interface WidgetQuickToolsProps {
  qrDataUrl?: string
  busy?: boolean
  onGenerateQr?: (value: string) => string | void | Promise<string | void>
}

type ToolId = 'qr' | 'lookup'

const TOOLS: Array<{ id: ToolId; label: string; icon: typeof QrCode }> = [
  { id: 'qr', label: 'QR', icon: QrCode },
  { id: 'lookup', label: '학번·이름 검색기', icon: UsersRound },
]

export default function WidgetQuickTools({
  qrDataUrl,
  busy = false,
  onGenerateQr,
}: WidgetQuickToolsProps) {
  const [active, setActive] = useState<ToolId>('qr')
  const [message, setMessage] = useState('')
  const [qrValue, setQrValue] = useState('')
  const [localQr, setLocalQr] = useState('')
  const visibleQr = localQr || qrDataUrl || ''
  const summary = active === 'qr'
    ? `QR · ${visibleQr ? '생성됨' : qrValue.trim() ? `입력 중 ${qrValue.trim()}` : '입력 대기'}`
    : '학번·이름 검색기'

  const flash = (value: string) => {
    setMessage(value)
    window.setTimeout(() => setMessage(''), 1_800)
  }

  const copy = async (value: string) => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      flash('클립보드에 복사했습니다.')
    } catch {
      flash('복사하지 못했습니다. 다시 시도해 주세요.')
    }
  }

  const generateQr = async () => {
    const value = qrValue.trim()
    if (!value || !onGenerateQr) return
    if (new TextEncoder().encode(value).length > 1_500) {
      flash('QR 내용이 너무 깁니다. 한글은 약 500자 이내로 줄여주세요.')
      return
    }
    try {
      const generated = await onGenerateQr(value)
      if (typeof generated === 'string') setLocalQr(generated)
    } catch {
      setLocalQr('')
      flash('QR을 만들지 못했습니다. 내용을 조금 줄여 다시 시도해 주세요.')
    }
  }

  return (
    <section className="widget-productivity-section widget-quick-tools no-drag" aria-label="빠른 도구">
      <WidgetModuleHeader title="빠른 도구" icon={<Sparkles size={13} />} summary={summary}
        badge={message && <small className="widget-tool-message"><Check size={10} />{message}</small>} />
      <WidgetModuleBody>
      <div className="widget-tool-tabs" role="tablist" aria-label="빠른 도구 선택">
        {TOOLS.map((tool) => {
          const Icon = tool.icon
          return (
            <button
              key={tool.id}
              type="button"
              role="tab"
              aria-selected={active === tool.id}
              className={active === tool.id ? 'active' : ''}
              onClick={() => setActive(tool.id)}
            >
              <Icon size={14} />{tool.label}
            </button>
          )
        })}
      </div>

      <div className="widget-tool-body">
        {active === 'qr' && (
          <div className="widget-tool-qr">
            <div className="widget-tool-inline-input">
              <input
                value={qrValue}
                maxLength={1_000}
                placeholder="주소나 안내 문구 입력"
                onChange={(event) => { setQrValue(event.target.value); setLocalQr('') }}
                onKeyDown={(event) => { if (event.key === 'Enter') void generateQr() }}
              />
              <button type="button" disabled={!qrValue.trim() || !onGenerateQr || busy} onClick={() => void generateQr()}>
                <QrCode size={12} /> 만들기
              </button>
            </div>
            {visibleQr ? (
              <div className="widget-qr-result">
                <img src={visibleQr} alt="입력한 내용의 QR코드" />
                <small>외부 서버로 내용을 보내지 않고 이 PC에서 생성했습니다.</small>
                <div className="widget-tool-button-row">
                  <button type="button" onClick={() => void copy(qrValue)}><Copy size={11} /> 내용 복사</button>
                  <a href={visibleQr} download="웅천고-QR코드.png"><Download size={11} /> PNG 저장</a>
                </div>
              </div>
            ) : <p className="widget-productivity-empty">QR로 보여줄 내용을 입력해 주세요.</p>}
          </div>
        )}

        {active === 'lookup' && (
          <Suspense fallback={<p>검색기를 여는 중…</p>}>
            <StudentLookup compact />
          </Suspense>
        )}
      </div>
      </WidgetModuleBody>
    </section>
  )
}
