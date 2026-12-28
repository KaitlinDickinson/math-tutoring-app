import { useMemo, useState } from 'react'
import { format, addDays, parseISO } from 'date-fns'
import { findBookingClashes, formatDate, occursOnDate } from '../lib/helpers'

const DAYS = [
  { v: 0, l: 'Sun' }, { v: 1, l: 'Mon' }, { v: 2, l: 'Tue' }, { v: 3, l: 'Wed' },
  { v: 4, l: 'Thu' }, { v: 5, l: 'Fri' }, { v: 6, l: 'Sat' }
]

// Last day of the month a date is in (yyyy-MM-dd): where a new repeating booking runs to.
const monthEnd = (iso) => { const d = parseISO(iso); return format(new Date(d.getFullYear(), d.getMonth() + 1, 0), 'yyyy-MM-dd') }

// The dates a booking (or the form) falls on, up to `max` of them.
function lessonDates(b, max = 400) {
  if (!b.startDate || !b.endDate || b.endDate < b.startDate) return []
  if (b.repeat === 'none') return [b.startDate]
  const out = []
  for (let d = parseISO(b.startDate); out.length < max; d = addDays(d, 1)) {
    const iso = format(d, 'yyyy-MM-dd')
    if (iso > b.endDate) break
    if (occursOnDate(b, iso)) out.push(iso)
  }
  return out
}

export default function BookingForm({ initial, students, groups = [], bookings = [], defaultDate, onSubmit, onCancel }) {
  const [form, setForm] = useState(() => initial ? { mode: 'inPerson', ...initial } : {
    type: 'individual',
    mode: 'inPerson',
    title: '',
    startTime: '10:00',
    endTime: '11:00',
    startDate: defaultDate,
    endDate: defaultDate,
    repeat: 'none',
    daysOfWeek: [],
    studentIds: [],
    ratesOverride: {}
  })

  const [query, setQuery] = useState('')

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  // A repeating booking runs to the end of the start date's month unless
  // Marisa picks a later date; one that doesn't repeat is a single day.
  const setStartDate = (v) => setForm((f) => ({
    ...f,
    startDate: v,
    endDate: f.repeat === 'none' ? v : (!f.endDate || f.endDate < v ? monthEnd(v) : f.endDate)
  }))
  const setRepeat = (v) => setForm((f) => ({
    ...f,
    repeat: v,
    endDate: v === 'none' ? f.startDate : (!f.endDate || f.endDate <= f.startDate ? monthEnd(f.startDate) : f.endDate)
  }))
  const [error, setError] = useState('')

  const q = query.trim().toLowerCase()
  // Archived students can't be added, but anyone already on the booking stays.
  const pickable = students.filter((s) => !s.archived || form.studentIds.includes(s.id))
  const visibleStudents = q
    ? pickable.filter((s) => `${s.firstName} ${s.lastName}`.toLowerCase().includes(q))
    : pickable

  const toggleStudent = (id) => {
    setForm((f) => {
      const has = f.studentIds.includes(id)
      const studentIds = has ? f.studentIds.filter((x) => x !== id) : [...f.studentIds, id]
      return { ...f, studentIds }
    })
  }

  // Ticks every (still registered) student in the group, keeping anyone
  // already ticked. More than one student makes it a group lesson.
  const addGroupStudents = (groupId) => {
    const group = groups.find((g) => g.id === groupId)
    if (!group) return
    const memberIds = (group.studentIds || []).filter((id) => students.some((s) => s.id === id))
    setForm((f) => {
      const studentIds = [...new Set([...f.studentIds, ...memberIds])]
      return { ...f, type: studentIds.length > 1 ? 'group' : f.type, studentIds }
    })
  }

  const toggleDay = (v) => {
    setForm((f) => {
      const has = f.daysOfWeek.includes(v)
      return { ...f, daysOfWeek: has ? f.daysOfWeek.filter((x) => x !== v) : [...f.daysOfWeek, v] }
    })
  }

  const setRateOverride = (studentId, rate) => {
    setForm((f) => ({ ...f, ratesOverride: { ...f.ratesOverride, [studentId]: Number(rate) || 0 } }))
  }

  // Warn (not block) about other lessons at overlapping times, so a double
  // booking can still be made on purpose.
  const clashes = useMemo(() => findBookingClashes(form, bookings, initial?.id), [form, bookings, initial])
  const studentClashes = clashes.filter((c) => c.sharedStudentIds.length > 0)
  const classClashes = clashes.filter((c) => c.sharedStudentIds.length === 0)
  const nameOf = (id) => { const s = students.find((st) => st.id === id); return s ? `${s.firstName} ${s.lastName}` : 'A student' }
  const whatOf = (b) => b.title || (b.type === 'group' ? 'Group lesson' : nameOf(b.studentIds?.[0]))
  const datesText = (dates) => {
    const shown = dates.slice(0, 3).map((d) => formatDate(d, 'EEE d MMM')).join(', ')
    return dates.length > 3 ? `${shown} and ${dates.length - 3} more date${dates.length - 3 === 1 ? '' : 's'}` : shown
  }

  // Which lessons this booking will put on the calendar.
  const dates = useMemo(() => lessonDates(form.repeat === 'none' ? { ...form, endDate: form.startDate } : form), [form])
  const noLessonsReason = dates.length > 0 ? ''
    : form.repeat === 'weekly' && form.daysOfWeek.length === 0 ? 'Pick the days it repeats on.'
      : `None of those days fall between ${formatDate(form.startDate)} and ${formatDate(form.endDate)}. Change the dates.`

  const submit = (e) => {
    e.preventDefault()
    if (form.studentIds.length === 0) return
    if (dates.length === 0) { setError(`This booking has no lessons, so it wouldn't show on the calendar. ${noLessonsReason}`); return }
    setError('')
    onSubmit(form.repeat === 'none' ? { ...form, endDate: form.startDate } : form)
  }

  return (
    <form onSubmit={submit}>
      <div className="field">
        <label>Session type</label>
        <div className="pill-row">
          <button type="button" className={`pill ${form.type === 'individual' ? 'active' : ''}`} onClick={() => set('type', 'individual')}>Individual lesson</button>
          <button type="button" className={`pill ${form.type === 'group' ? 'active' : ''}`} onClick={() => set('type', 'group')}>Group lesson</button>
        </div>
      </div>

      <div className="field">
        <label>Lesson format</label>
        <div className="pill-row">
          <button type="button" className={`pill ${form.mode !== 'online' ? 'active' : ''}`} onClick={() => set('mode', 'inPerson')}>In person</button>
          <button type="button" className={`pill ${form.mode === 'online' ? 'active' : ''}`} onClick={() => set('mode', 'online')}>Online</button>
        </div>
        {form.mode === 'online' && (
          <span className="field-hint">Online students don't sign in. Each lesson is marked attended automatically. Untick anyone absent in the Calendar's Day view.</span>
        )}
      </div>

      <div className="field">
        <label>Title (optional)</label>
        <input placeholder="e.g. Grade 10 Algebra" value={form.title} onChange={(e) => set('title', e.target.value)} />
      </div>

      <div className="field-row">
        <div className="field">
          <label>Start time</label>
          <input type="time" required value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
        </div>
        <div className="field">
          <label>End time</label>
          <input type="time" required value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label>{form.repeat === 'none' ? 'Date' : 'Starts on'}</label>
          <input type="date" required value={form.startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div className="field">
          <label>Repeat</label>
          <select value={form.repeat} onChange={(e) => setRepeat(e.target.value)}>
            <option value="none">Doesn't repeat</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly on selected days</option>
          </select>
        </div>
      </div>

      {form.repeat === 'weekly' && (
        <div className="field">
          <label>Repeat on</label>
          <div className="pill-row">
            {DAYS.map((d) => (
              <button type="button" key={d.v} className={`pill ${form.daysOfWeek.includes(d.v) ? 'active' : ''}`} onClick={() => toggleDay(d.v)}>{d.l}</button>
            ))}
          </div>
        </div>
      )}

      {form.repeat !== 'none' && (
        <div className="field">
          <label>Repeat until</label>
          <input type="date" required value={form.endDate} min={form.startDate} onChange={(e) => set('endDate', e.target.value)} style={{ maxWidth: 220 }} />
          <span className={`field-hint ${dates.length === 0 ? 'booking-none' : ''}`}>
            {dates.length > 0
              ? `${dates.length >= 400 ? '400+' : dates.length} lesson${dates.length === 1 ? '' : 's'}: ${formatDate(dates[0], 'EEE d MMM')} – ${formatDate(dates[dates.length - 1], 'EEE d MMM yyyy')}`
              : `No lessons yet. ${noLessonsReason}`}
          </span>
        </div>
      )}

      <div className="field">
        <label>{form.type === 'group' ? 'Students in this group' : 'Student'}</label>
        {groups.length > 0 && (
          <div className="group-add-row">
            <select value="" onChange={(e) => addGroupStudents(e.target.value)} aria-label="Add a saved group">
              <option value="">Add a saved group…</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{g.name} ({(g.studentIds || []).filter((id) => students.some((s) => s.id === id)).length})</option>
              ))}
            </select>
            {form.studentIds.length > 0 && <span className="muted">{form.studentIds.length} selected</span>}
          </div>
        )}
        <div className="search-wrap" style={{ marginBottom: 8 }}>
          <span className="search-icon">🔍</span>
          <input
            placeholder="Search students…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
          />
        </div>
        <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid #cdd3de', borderRadius: 3 }}>
          {visibleStudents.length === 0 && (
            <div style={{ padding: '9px 12px', fontSize: 14, color: '#6b7280' }}>No students match "{query}"</div>
          )}
          {visibleStudents.map((s) => (
            <label key={s.id} className="checkbox-row" style={{ padding: '9px 12px', borderBottom: '1px solid #eef0eb' }}>
              <input
                type={form.type === 'group' ? 'checkbox' : 'radio'}
                name="studentPick"
                checked={form.studentIds.includes(s.id)}
                onChange={() => form.type === 'group' ? toggleStudent(s.id) : set('studentIds', [s.id])}
              />
              {s.firstName} {s.lastName}
            </label>
          ))}
        </div>
      </div>

      {form.studentIds.length > 0 && (
        <div className="field">
          <label>{form.type === 'group' ? 'Rate per hour for each student' : 'Rate per hour'}</label>
          {form.studentIds.map((id) => {
            const s = students.find((st) => st.id === id)
            return (
              <div key={id} className="field-row" style={{ marginBottom: 8, alignItems: 'center' }}>
                <span style={{ flex: 1, fontSize: 14 }}>{s?.firstName} {s?.lastName}</span>
                <input
                  type="number" min="0" step="0.01" style={{ maxWidth: 110 }}
                  value={form.ratesOverride[id] ?? s?.hourlyRate ?? ''}
                  onChange={(e) => setRateOverride(id, e.target.value)}
                />
              </div>
            )
          })}
        </div>
      )}

      {clashes.length > 0 && (
        <div className="clash-box">
          {studentClashes.map((c) => (
            <p key={c.booking.id} className="clash-student">
              ⚠ <strong>{c.sharedStudentIds.map(nameOf).join(', ')}</strong> {c.sharedStudentIds.length > 1 ? 'are' : 'is'} already
              booked {c.booking.startTime}–{c.booking.endTime} <em>({whatOf(c.booking)})</em> on {datesText(c.dates)}.
            </p>
          ))}
          {classClashes.map((c) => (
            <p key={c.booking.id} className="clash-class">
              ⚠ Another lesson is already on at {c.booking.startTime}–{c.booking.endTime} <em>({whatOf(c.booking)})</em> on {datesText(c.dates)}.
            </p>
          ))}
        </div>
      )}

      {error && <p className="booking-none" style={{ margin: '12px 0 0' }}>{error}</p>}
      <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
        <button type="button" className="btn btn-outline" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-accent" disabled={form.studentIds.length === 0}>
          {clashes.length > 0 ? 'Save anyway' : initial ? 'Save changes' : 'Add booking'}
        </button>
      </div>
    </form>
  )
}
