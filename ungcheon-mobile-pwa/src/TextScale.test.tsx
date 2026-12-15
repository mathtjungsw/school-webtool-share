import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import TextScale from './shared/workCenter/TextScale'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  for (const key of ['pc', 'mobile', 'widget']) localStorage.removeItem('ungcheon.font.v1.' + key)
  document.documentElement.style.removeProperty('--uc-text-scale')
  delete document.documentElement.dataset.fontSize
})

it('remembers each surface separately, respects the limits and resets to 100%', () => {
  const mobile = render(<TextScale surface="mobile" />)
  const plus = screen.getByRole('button', { name: '글자 크게' })
  for (let n = 0; n < 3; n++) fireEvent.click(plus)
  expect(plus).toBeDisabled()
  expect(document.documentElement.style.getPropertyValue('--uc-text-scale')).toBe('1.3')
  mobile.unmount()
  const widget = render(<TextScale surface="widget" />)
  expect(screen.getByText('100%')).toBeVisible()
  const minus = screen.getByRole('button', { name: '글자 작게' })
  fireEvent.click(minus)
  expect(minus).toBeDisabled()
  widget.unmount()
  render(<TextScale surface="mobile" />)
  fireEvent.click(screen.getByText('130%'))
  expect(localStorage.getItem('ungcheon.font.v1.mobile')).toBe('100')
  expect(localStorage.getItem('ungcheon.font.v1.widget')).toBe('90')
})

it('keeps controls usable if stored data is invalid or storage is blocked', () => {
  localStorage.setItem('ungcheon.font.v1.pc', '999')
  const pc = render(<TextScale surface="pc" />)
  expect(screen.getByText('100%')).toBeVisible()
  pc.unmount()
  const blocked = () => { throw new Error('storage blocked') }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
  render(<TextScale surface="pc" />)
  fireEvent.click(screen.getByRole('button', { name: '글자 크게' }))
  expect(screen.getByText('110%')).toBeVisible()
})
