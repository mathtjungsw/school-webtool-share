import { addWeeks, format, parseISO } from 'date-fns'
import { SECOND_SEMESTER_END, SECOND_SEMESTER_START, weekDates } from '../../services/teacherTimetableCalendar'

export default function ExchangeWeekPicker({ label, week, today, onChange }: { label:string; week:string; today:string; onChange:(date:string)=>void }) {
  const shift = (weeks:number) => format(addWeeks(parseISO(week),weeks),'yyyy-MM-dd')
  const setDate = (date:string) => { if(date) onChange(weekDates(date)[0]) }
  return <fieldset className="card p-3">
    <legend className="px-1 text-sm font-bold">{label}</legend>
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn-secondary" disabled={shift(-1)<weekDates(SECOND_SEMESTER_START)[0]} onClick={()=>setDate(shift(-1))}>이전 주</button>
      <button className="btn-secondary" onClick={()=>setDate(today)}>이번 주</button>
      <button className="btn-secondary" disabled={shift(1)>SECOND_SEMESTER_END} onClick={()=>setDate(shift(1))}>다음 주</button>
      <input className="input-field" aria-label={label+' 날짜 선택'} type="date" min={weekDates(SECOND_SEMESTER_START)[0]} max={SECOND_SEMESTER_END} value={week} onChange={e=>setDate(e.target.value)} />
    </div>
    <p className="mt-2 text-sm">{week} ~ {weekDates(week)[4]}</p>
  </fieldset>
}
