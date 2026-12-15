import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Center from './shared/workCenter/Center'
import { noticeKey, stateOf } from './shared/workCenter/types'
import { schoolPeriod } from './attendance-lab/DailyReview'

beforeEach(()=>{
  HTMLDialogElement.prototype.showModal=function(){this.open=true}
  HTMLDialogElement.prototype.close=function(){this.open=false}
})
afterEach(cleanup)
const task={id:'t',title:'가상 조사',description:'조사 안내',deadline:'2026-12-15',endTime:'12:30',
  closed:false,items:[{id:'1',label:'수신 확인'}],checked:[],memo:'',revision:'latest',updatedAt:''}
it('uses KST for the current class and distinguishes deadline, completion and closure',()=>{
  const day='2026-12-15'
  const at=(time:string)=>Date.parse(day+'T'+time+':00+09:00')
  expect(schoolPeriod(day,at('08:40'))).toBe(1)
  expect(schoolPeriod(day,at('09:30'))).toBe(0)
  expect(schoolPeriod(day,at('12:45'))).toBe(0)
  expect(schoolPeriod(day,at('15:40'))).toBe(7)
  expect(schoolPeriod('2026-12-16',at('15:40'))).toBe(0)
  expect(stateOf(task,at('12:30'))).toBe('오늘 마감')
  expect(stateOf(task,at('12:31'))).toBe('기한 초과')
  expect(stateOf({...task,checked:['1']},at('12:31'))).toBe('완료')
  expect(stateOf({...task,closed:true},at('12:31'))).toBe('마감 종료')
})
it('opens public help without a hub request and searches the reviewed catalogue',async()=>{
  const request=vi.fn()
  render(<Center help name="가상" request={request} onClose={()=>{}}/>)
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'출결 마감'}})
  expect(screen.getByText(/마감 후 수정/)).toBeInTheDocument()
  expect(request).not.toHaveBeenCalled()
})
it('changes exactly one notice and submits the current revision only for this viewer',async()=>{
  const first={id:10,title:'가상 알림',body:'가상 내용'}
  const second={...first,id:12,title:'다른 알림'}
  const key=noticeKey(first)
  expect(noticeKey({...first,body:'새 내용'})).not.toBe(key)
  const request=vi.fn().mockResolvedValue({notices:[first,second],tasks:[task],reads:{}})
  render(<Center name="가상" request={request} onClose={()=>{}}/>)
  fireEvent.click(await screen.findByText('학교 공지'))
  request.mockResolvedValueOnce({reads:{[key]:'2026-12-15'}})
  fireEvent.click(await screen.findByText(/가상 알림/))
  expect(await screen.findByText('안 읽음으로 변경')).toBeInTheDocument()
  expect(request).toHaveBeenCalledWith('setNoticeRead',{key,read:true})
  expect(screen.getAllByText('안 읽음',{selector:'small'})).toHaveLength(1)
  fireEvent.click(screen.getByText('내 업무'))
  fireEvent.click(screen.getByText(/가상 조사/))
  fireEvent.click(screen.getByLabelText('수신 확인'))
  fireEvent.click(screen.getByText('응답 저장'))
  await waitFor(()=>expect(request).toHaveBeenCalledWith('submitStaffChecklist',expect.objectContaining({
    checklistId:'t',teacherName:'가상',checkedItemIds:['1'],expectedRevision:'latest'
  })))
  expect(await screen.findByText('응답을 저장했습니다.')).toBeInTheDocument()
})
