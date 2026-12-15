import { useLayoutEffect, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import './textScale.css'

type Surface = 'pc' | 'widget' | 'mobile'
const sizes = [90, 100, 110, 120, 130]

function read(key: string) {
  try {
    const saved = Number(localStorage.getItem(key))
    if (sizes.includes(saved)) return saved
  } catch { /* Storage can be unavailable in a private browser. */ }
  return 100
}

export default function TextScale({ surface }: { surface: Surface }) {
  const key = 'ungcheon.font.v1.' + surface
  const [size, setSize] = useState(() => read(key))
  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--uc-text-scale', String(size / 100))
    root.dataset.fontSize = String(size)
  }, [size])

  function change(next: number) {
    if (!sizes.includes(next)) return
    setSize(next)
    try { localStorage.setItem(key, String(next)) } catch { /* Keep the in-memory selection. */ }
  }

  return <span className={'uc-text-scale no-drag uc-scale-' + surface} role="group" aria-label="글자 크기">
    <button type="button" title="글자 작게" aria-label="글자 작게" disabled={size === 90} onClick={() => change(size - 10)}>가<Minus size={12} /></button>
    <button type="button" title="기본 크기로 복원" aria-label={'글자 크기 ' + size + '%, 기본 크기로 복원'} onClick={() => change(100)}><span aria-live="polite">{size}%</span></button>
    <button type="button" title="글자 크게" aria-label="글자 크게" disabled={size === 130} onClick={() => change(size + 10)}>가<Plus size={13} /></button>
  </span>
}
