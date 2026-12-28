import { format, parseISO, addDays } from 'date-fns'
import { durationHours, formatCurrency, formatDate, invoicePayments, totalPaid, CREDIT_METHOD, bookingRate, occursOnDate } from './helpers.js'

const pad = (n) => String(n).padStart(2, '0')
const iso = (d) => format(d, 'yyyy-MM-dd')
const round = (n) => Math.round(n * 100) / 100

export const WEEKDAYS = [
  { v: 1, short: 'Mon', long: 'Monday' }, { v: 2, short: 'Tue', long: 'Tuesday' }, { v: 3, short: 'Wed', long: 'Wednesday' },
  { v: 4, short: 'Thu', long: 'Thursday' }, { v: 5, short: 'Fri', long: 'Friday' }, { v: 6, short: 'Sat', long: 'Saturday' },
  { v: 0, short: 'Sun', long: 'Sunday' }
]
export const weekdayName = (v, plural = false) => {
  const d = WEEKDAYS.find((w) => w.v === Number(v))
  return d ? `${d.long}${plural ? 's' : ''}` : ''
}

// ---------- South African public holidays ----------

/** Easter Sunday for a year (Gregorian calendar), as a Date. */
export function easterSunday(year) {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(year, month - 1, day)
}

/**
 * South Africa's public holidays for a year, [{ date, label }] in date
 * order. A holiday on a Sunday moves to the Monday (Public Holidays Act).
 */
export function saPublicHolidays(year) {
  const fixed = [
    ['01-01', "New Year's Day"], ['03-21', 'Human Rights Day'], ['04-27', 'Freedom Day'],
    ['05-01', "Workers' Day"], ['06-16', 'Youth Day'], ['08-09', "National Women's Day"],
    ['09-24', 'Heritage Day'], ['12-16', 'Day of Reconciliation'], ['12-25', 'Christmas Day'],
    ['12-26', 'Day of Goodwill']
  ]
  const list = []
  fixed.forEach(([md, label]) => {
    const d = parseISO(`${year}-${md}`)
    list.push({ date: iso(d), label })
    if (d.getDay() === 0) list.push({ date: iso(addDays(d, 1)), label: `${label} (observed)` })
  })
  const easter = easterSunday(year)
  list.push({ date: iso(addDays(easter, -2)), label: 'Good Friday' })
  list.push({ date: iso(addDays(easter, 1)), label: 'Family Day' })
  return list.sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Days with no lessons between two ISO dates, as a Map date -> reason:
 * public holidays (unless ticked as open in Settings) and the closure days
 * from Settings > Quotes ({ date, endDate?, label }).
 */
export function closedDays(settings, fromISO, toISO) {
  const map = new Map()
  if (!fromISO || !toISO || fromISO > toISO) return map
  const open = new Set(settings?.openHolidays || [])
  for (let y = Number(fromISO.slice(0, 4)); y <= Number(toISO.slice(0, 4)); y++) {
    saPublicHolidays(y).forEach((h) => {
      if (h.date >= fromISO && h.date <= toISO && !open.has(h.date)) map.set(h.date, h.label)
    })
  }
  ;(settings?.closures || []).forEach((c) => {
    if (!c.date) return
    const end = c.endDate && c.endDate >= c.date ? c.endDate : c.date
    for (let d = parseISO(c.date); iso(d) <= end; d = addDays(d, 1)) {
      const day = iso(d)
      if (day >= fromISO && day <= toISO && !map.has(day)) map.set(day, c.label || 'Closed')
    }
  })
  return map
}

// ---------- Period ----------

/**
 * The period buttons on a quote: the rest of this month, and next month.
 * Prepayment is normally for one month; Marisa changes the dates for longer.
 */
export function monthPresets(today) {
  const d = parseISO(today)
  const end = (y, m) => iso(new Date(y, m + 1, 0))
  const next = new Date(d.getFullYear(), d.getMonth() + 1, 1)
  return [
    { key: 'this', label: `This month · ${format(d, 'MMMM')}`, name: format(d, 'MMMM yyyy'), from: today, to: end(d.getFullYear(), d.getMonth()) },
    { key: 'next', label: `Next month · ${format(next, 'MMMM')}`, name: format(next, 'MMMM yyyy'), from: iso(next), to: end(next.getFullYear(), next.getMonth()) }
  ]
}

/**
 * The period a new quote starts on: this month until the day next month's
 * invoices are made (the 20th), next month from then on.
 */
export function defaultMonthPreset(today, issueDay = PREPAID_ISSUE_DAY) {
  const [thisMonth, nextMonth] = monthPresets(today)
  return Number(today.slice(8, 10)) >= issueDay ? nextMonth : thisMonth
}

/**
 * The warning beside a prepaid student's paid lessons still to come:
 * "2 lessons left", then "1 lesson left", then none left. Null when there
 * are more than LOW_BALANCE_LESSONS. `tone` is 'owed' (amber) or 'late' (red).
 */
export function lessonsLeftNote(left, owing = 0) {
  if (left == null || left > LOW_BALANCE_LESSONS) return null
  if (left <= 0) return { text: owing > 0 ? 'No paid lessons left · waiting for payment' : 'No paid lessons left', tone: 'late' }
  return { text: `${left} lesson${left === 1 ? '' : 's'} left`, tone: left === 1 ? 'late' : 'owed' }
}

// ---------- Recurring monthly quotes ----------

/** A whole calendar month as a quote period ({ key, name, from, to }). */
export function monthPeriod(year, month) {
  const first = new Date(year, month, 1)
  return { key: `${year}-${pad(month + 1)}`, name: format(first, 'MMMM yyyy'), from: iso(first), to: iso(new Date(year, month + 1, 0)) }
}

const slotKey = (s) => `${Number(s.day)}|${s.startTime}|${s.endTime}`
const mondayFirst = (a, b) => ((Number(a.day) + 6) % 7) - ((Number(b.day) + 6) % 7) || a.startTime.localeCompare(b.startTime)

/**
 * A student's usual weekly lessons, as quote slots: their weekly bookings
 * on the calendar that run this month or later (so the times, rate and
 * format are what's really booked), or else the slots on their latest
 * accepted quote. Monday first. Empty when there's nothing to go on.
 */
export function usualSlots(student, bookings, quotes, today) {
  if (!student) return []
  const monthStart = today.slice(0, 8) + '01'
  const seen = new Map()
  ;(bookings || [])
    .filter((b) => b.repeat === 'weekly' && !b.walkIn && b.studentIds?.includes(student.id) && (!b.endDate || b.endDate >= monthStart))
    .forEach((b) => (b.daysOfWeek || []).forEach((day) => {
      const slot = {
        day: Number(day), startTime: b.startTime, endTime: b.endTime, rate: bookingRate(b, student),
        mode: b.mode === 'online' ? 'online' : 'inPerson', type: b.type || 'individual', title: b.title || ''
      }
      if (!seen.has(slotKey(slot))) seen.set(slotKey(slot), slot)
    }))
  if (seen.size) return [...seen.values()].sort(mondayFirst)
  const last = (quotes || [])
    .filter((x) => x.studentId === student.id && x.status === 'accepted' && x.slots?.length)
    .sort((a, b) => (b.to || '').localeCompare(a.to || ''))[0]
  return last ? last.slots.map((s) => ({ ...s, day: Number(s.day), rate: Number(s.rate) || 0 })).sort(mondayFirst) : []
}

/** Does the student already have a quote (not declined) for any of this period? */
export const quoteFor = (quotes, studentId, period) => (quotes || []).find((x) =>
  x.studentId === studentId && x.status !== 'declined' && x.from <= period.to && x.to >= period.from) || null

/**
 * The student's own quote for this month (not declined): one that starts
 * and ends inside it. Every student gets one each month, so a longer quote
 * (a term, say) doesn't count; see `longerQuotes`.
 */
export const monthQuoteFor = (quotes, studentId, period) => (quotes || []).find((x) =>
  x.studentId === studentId && x.status !== 'declined' && x.from >= period.from && x.to <= period.to) || null

/** Quotes (not declined) running over several months that include this one. */
export const longerQuotes = (quotes, studentId, period) => (quotes || []).filter((x) =>
  x.studentId === studentId && x.status !== 'declined' && x.from <= period.to && x.to >= period.from && (x.from < period.from || x.to > period.to))

/**
 * A ready-made quote for one student and one month, from their usual
 * lessons, with closed days left out and their bursary and discount: the
 * same data the quote editor saves. Null when there are no lessons.
 */
export function prepareQuote({ student, slots, period, settings, today, skipped = [], included = [], fromCalendar = false }) {
  const lessons = quoteLessons({ from: period.from, to: period.to, slots, skipped, included, closed: closedDays(settings, period.from, period.to) })
  const b = studentBursary(student)
  const qs = settings?.quotes || {}
  const discountPercent = Number(isPrepaid(student) && student.prepayDiscount != null ? student.prepayDiscount : qs.discountPercent) || 0
  const totals = quoteTotals(lessons, { bursaryPercent: b?.percent || 0, discountPercent })
  if (totals.lessonCount === 0) return null
  return {
    date: today,
    studentId: student.id,
    studentName: `${student.firstName} ${student.lastName}`.trim(),
    accountable: student.accountable || null,
    periodName: period.name,
    from: period.from,
    to: period.to,
    slots,
    skipped,
    included,
    lessons,
    ...totals,
    fromCalendar,
    bursaryPercent: b?.percent || 0,
    bursarySponsor: b?.sponsor || '',
    sponsor: b ? Object.fromEntries(Object.keys(EMPTY_SPONSOR).map((k) => [k, (b[k] || '').trim()])) : null,
    discountPercent,
    validUntil: iso(addDays(parseISO(today), Number(qs.validDays) || DEFAULT_QUOTE_VALID_DAYS)),
    note: (qs.note || '').trim()
  }
}

/**
 * A student's lessons on the calendar in a period, one per booking per
 * date (walk-ins left out): [{ date, slot }], the slot being that lesson's
 * weekday, times, rate and format.
 */
export function calendarLessons(student, bookings, period) {
  const mine = (bookings || []).filter((b) => !b.walkIn && b.studentIds?.includes(student.id))
  const out = []
  for (let d = parseISO(period.from); iso(d) <= period.to; d = addDays(d, 1)) {
    const date = iso(d)
    mine.forEach((b) => {
      if (!occursOnDate(b, date)) return
      out.push({ date, slot: {
        day: d.getDay(), startTime: b.startTime, endTime: b.endTime, rate: bookingRate(b, student),
        mode: b.mode === 'online' ? 'online' : 'inPerson', type: b.type || 'individual', title: b.title || ''
      } })
    })
  }
  return out
}

/**
 * Quote slots that give exactly the lessons on the calendar: one slot per
 * weekday + time + rate + format, then every other date those slots would
 * fall on is left out (`skipped`), and any calendar lesson on a public
 * holiday or closed day is put back (`included`).
 */
export function calendarQuoteParts(lessonsOnCal, period, settings) {
  const fullKey = (s) => [s.day, s.startTime, s.endTime, s.rate, s.mode, s.type, s.title].join('|')
  const slots = []
  const index = new Map()
  ;[...lessonsOnCal].sort((a, b) => mondayFirst(a.slot, b.slot)).forEach(({ slot }) => {
    if (!index.has(fullKey(slot))) { index.set(fullKey(slot), slots.length); slots.push(slot) }
  })
  const want = new Set(lessonsOnCal.map((l) => `${index.get(fullKey(l.slot))}|${l.date}`))
  const all = quoteLessons({ from: period.from, to: period.to, slots, closed: closedDays(settings, period.from, period.to) })
  return {
    slots,
    skipped: all.filter((l) => !l.closed && !want.has(l.key)).map((l) => l.key),
    included: all.filter((l) => l.closed && want.has(l.key)).map((l) => l.key)
  }
}

/**
 * A draft quote brought in line with the calendar for its period, or null
 * when nothing would change (or it isn't a draft, or the student has nothing
 * on the calendar then). `replace`: the quote becomes exactly what's on the
 * calendar; otherwise the quote's own lessons stay and calendar lessons it
 * doesn't have yet (same date and start time) are added. With `ownOnly`,
 * "the quote's own lessons" are the ones it had before the calendar was
 * first added (`calendarBase`), so a lesson taken off the calendar comes off
 * again. The bursary and discount stay as they are on the quote.
 * `added`/`removed`: lesson counts.
 */
export function draftWithCalendar(quote, student, bookings, settings, { replace = false, ownOnly = false } = {}) {
  if (!quote || quote.status !== 'draft' || !student || !quote.from || !quote.to) return null
  const period = { from: quote.from, to: quote.to }
  const onCal = calendarLessons(student, bookings, period)
  const base = ownOnly && Array.isArray(quote.calendarBase) ? new Set(quote.calendarBase) : null
  // Nothing on the calendar: leave the quote, unless calendar lessons added before must come off.
  if (!onCal.length && (replace || !base)) return null
  const closed = closedDays(settings, period.from, period.to)
  const current = (quote.lessons || quoteLessons({ ...period, slots: quote.slots, skipped: quote.skipped, included: quote.included, closed }))
    .filter((l) => l.on)
  const at = (date, slot) => `${date}|${slot.startTime}`
  const own = replace ? [] : current.map((l) => ({ date: l.date, slot: quote.slots?.[l.slot] }))
    .filter((l) => l.slot && (!base || base.has(at(l.date, l.slot))))
  const ownAt = new Set(own.map((l) => at(l.date, l.slot)))
  const combined = [...own, ...onCal.filter((l) => !ownAt.has(at(l.date, l.slot)))]
  const parts = calendarQuoteParts(combined, period, settings)
  const lessons = quoteLessons({ ...period, slots: parts.slots, skipped: parts.skipped, included: parts.included, closed })
  const sig = (list, slots) => list.filter((l) => l.on).map((l) => {
    const s = slots?.[l.slot] || {}
    return [l.date, l.startTime, l.endTime, Number(l.rate), s.mode, s.type || 'individual', s.title || ''].join('|')
  }).sort()
  const before = sig(current, quote.slots)
  const after = sig(lessons, parts.slots)
  if (before.join('#') === after.join('#') || after.length === 0) return null
  const totals = quoteTotals(lessons, { bursaryPercent: quote.bursaryPercent || 0, discountPercent: quote.discountPercent || 0 })
  const was = new Set(before)
  const now = new Set(after)
  return {
    slots: parts.slots,
    skipped: parts.skipped,
    included: parts.included,
    lessons,
    ...totals,
    ...(replace ? {} : { calendarBase: [...ownAt] }),
    added: after.filter((x) => !was.has(x)).length,
    removed: before.filter((x) => !now.has(x)).length
  }
}

/** Drafts that keep themselves in line with the calendar: made by Prepare (or on the 20th) and never edited by hand. */
export const followsCalendar = (quote) => quote?.status === 'draft' && quote.prepared === true && !quote.updatedAt

/**
 * Who a month's quotes can be prepared for, and the ready-made quote:
 * - anyone with lessons on the calendar that month gets a quote for exactly
 *   those lessons (`source: 'calendar'`), whether they prepay or not;
 * - a prepaid student with nothing on the calendar yet gets last month's
 *   usual lessons (`source: 'usual'`), carried on when it's accepted.
 * `reason` says why there's no quote: 'has-quote' (their quote for this
 * month, `existing`) or 'no-lessons'. A longer quote that runs over this
 * month doesn't stop a new one; it's listed in `longer`. Students who pay
 * monthly and have no lessons are left out.
 */
export function monthQuoteRows({ students, bookings, quotes, settings, period, today }) {
  const name = (s) => `${s.firstName} ${s.lastName}`.trim()
  return (students || [])
    .filter((s) => !s.archived)
    .map((student) => {
      const prepaid = isPrepaid(student)
      const existing = monthQuoteFor(quotes, student.id, period)
      const longer = longerQuotes(quotes, student.id, period)
      const onCal = calendarLessons(student, bookings, period)
      let slots = []
      let draft = null
      let source = null
      if (onCal.length) {
        const parts = calendarQuoteParts(onCal, period, settings)
        slots = parts.slots
        source = 'calendar'
        if (!existing) draft = prepareQuote({ student, slots, period, settings, today, skipped: parts.skipped, included: parts.included, fromCalendar: true })
      } else if (prepaid) {
        slots = usualSlots(student, bookings, quotes, today)
        source = slots.length ? 'usual' : null
        if (!existing && slots.length) draft = prepareQuote({ student, slots, period, settings, today })
      } else {
        return null
      }
      return { student, prepaid, slots, existing, longer, draft, source, reason: existing ? 'has-quote' : draft ? null : 'no-lessons' }
    })
    .filter(Boolean)
    .sort((a, b) => (!!a.reason - !!b.reason) || (b.prepaid - a.prepaid) || name(a.student).localeCompare(name(b.student)))
}

/**
 * For accepting a quote: are all of this slot's lessons already on the
 * calendar for the student (a quote made from the calendar)? Then nothing
 * needs adding.
 */
export function slotOnCalendar(bookings, studentId, slot, lessons, slotIndex) {
  const dates = (lessons || []).filter((l) => l.slot === slotIndex && l.on).map((l) => l.date)
  if (!dates.length || !studentId) return false
  const mine = (bookings || []).filter((b) => !b.walkIn && b.studentIds?.includes(studentId) && b.startTime === slot.startTime && b.endTime === slot.endTime)
  return dates.every((d) => mine.some((b) => occursOnDate(b, d)))
}

/**
 * For accepting a quote: the student's own weekly booking (theirs alone)
 * on the same day and times that ends shortly before the quote starts, so
 * it can be continued instead of adding a second booking. Same rate only.
 */
export function continuingBooking(bookings, student, slot, quoteFrom) {
  const studentId = student.id
  const monthBefore = iso(addDays(parseISO(quoteFrom), -35))
  return (bookings || [])
    .filter((b) => b.repeat === 'weekly' && !b.walkIn && b.studentIds?.length === 1 && b.studentIds[0] === studentId &&
      b.daysOfWeek?.length === 1 && Number(b.daysOfWeek[0]) === Number(slot.day) &&
      b.startTime === slot.startTime && b.endTime === slot.endTime &&
      b.endDate && b.endDate < quoteFrom && b.endDate >= monthBefore &&
      Number(bookingRate(b, student)) === Number(slot.rate))
    .sort((a, b) => b.endDate.localeCompare(a.endDate))[0] || null
}

// ---------- Quote calculation ----------

/**
 * Every lesson a quote covers: each weekly slot ({ day 0-6, startTime,
 * endTime, rate, mode, type, title }) on each matching date from `from` to
 * `to`. Closed days are left out unless their key is in `included`; any
 * other date whose key is in `skipped` was unticked by hand. Each lesson
 * has a `key` of "slotIndex|date". Returns them in date order with
 * { key, slot, date, startTime, endTime, hours, rate, amount, closed, on }.
 */
export function quoteLessons({ from, to, slots, skipped = [], included = [], closed = new Map() }) {
  const out = []
  if (!from || !to || from > to) return out
  const skip = new Set(skipped)
  const inc = new Set(included)
  // Keep a runaway date range (a typo like 2207) from freezing the page.
  const last = to < addYearISO(from, 2) ? to : addYearISO(from, 2)
  for (let d = parseISO(from); iso(d) <= last; d = addDays(d, 1)) {
    const date = iso(d)
    const dow = d.getDay()
    ;(slots || []).forEach((slot, i) => {
      if (Number(slot.day) !== dow || !slot.startTime || !slot.endTime || slot.startTime >= slot.endTime) return
      const key = `${i}|${date}`
      const closedLabel = closed.get(date) || null
      const on = closedLabel ? inc.has(key) : !skip.has(key)
      const hours = durationHours(slot.startTime, slot.endTime)
      const rate = Number(slot.rate) || 0
      out.push({ key, slot: i, date, startTime: slot.startTime, endTime: slot.endTime, hours, rate, amount: round(hours * rate), closed: closedLabel, on })
    })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
}
const addYearISO = (dateISO, years) => `${Number(dateISO.slice(0, 4)) + years}${dateISO.slice(4)}`

/**
 * The money side of a quote from its lessons. The bursary comes off first
 * (a percentage of the full price), then the prepay discount comes off what
 * the parent still pays. All amounts are positive; `total` is what the
 * parent pays.
 */
export function quoteTotals(lessons, { bursaryPercent = 0, discountPercent = 0 } = {}) {
  const billed = lessons.filter((l) => l.on)
  const subtotal = round(billed.reduce((sum, l) => sum + l.amount, 0))
  const bursaryAmount = round(subtotal * clampPct(bursaryPercent) / 100)
  const discountAmount = round((subtotal - bursaryAmount) * clampPct(discountPercent) / 100)
  return {
    lessonCount: billed.length,
    hours: billed.reduce((sum, l) => sum + l.hours, 0),
    subtotal,
    bursaryAmount,
    discountAmount,
    total: round(subtotal - bursaryAmount - discountAmount)
  }
}
const clampPct = (p) => Math.min(100, Math.max(0, Number(p) || 0))

/** Lessons and full price per month, [{ year, month, count, amount }]. */
export function quoteMonths(lessons) {
  const map = new Map()
  lessons.filter((l) => l.on).forEach((l) => {
    const k = l.date.slice(0, 7)
    const m = map.get(k) || { year: Number(k.slice(0, 4)), month: Number(k.slice(5, 7)) - 1, count: 0, amount: 0 }
    m.count += 1
    m.amount = round(m.amount + l.amount)
    map.set(k, m)
  })
  return [...map.values()].sort((a, b) => (a.year - b.year) || (a.month - b.month))
}

/** "Mondays 15:00–16:00 · In person · Individual". */
export function slotLabel(slot) {
  const bits = [`${weekdayName(slot.day, true)} ${slot.startTime}–${slot.endTime}`]
  bits.push(slot.mode === 'online' ? 'Online' : 'In person')
  bits.push(slot.type === 'group' ? 'Group' : 'Individual')
  return bits.join(' · ')
}

/** Q2701 for the first quote of 2027. */
export const formatQuoteNumber = (year, seq) => `Q${String(year).slice(-2)}${pad(seq)}`

export const QUOTE_STATUSES = {
  draft: { label: 'Draft', badge: 'badge-draft' },
  sent: { label: 'Sent', badge: 'badge-unpaid' },
  accepted: { label: 'Accepted', badge: 'badge-paid' },
  declined: { label: 'Declined', badge: 'badge-declined' }
}

/** What a quote shows as, and the Quotes filters: by where its money is. */
export const QUOTE_STATES = {
  draft: { label: 'Draft', badge: 'badge-draft', hint: 'Made, not sent yet' },
  awaiting: { label: 'Awaiting payment', badge: 'badge-unpaid', hint: 'Sent, or accepted but not paid in full' },
  received: { label: 'Payment received', badge: 'badge-paid', hint: 'Paid in full' },
  declined: { label: 'Declined', badge: 'badge-declined', hint: 'The parent said no' }
}

const monthNo = (isoDate) => Number(isoDate.slice(0, 4)) * 12 + Number(isoDate.slice(5, 7)) - 1

/** The invoices an approved quote pays: its student's invoices for the months it covers, earliest first. */
export function quoteInvoices(x, invoices) {
  if (x.status !== 'accepted' || !x.studentId || !x.from || !x.to) return []
  const first = monthNo(x.from)
  const last = monthNo(x.to)
  return (invoices || []).filter((inv) => inv.studentId === x.studentId && inv.year * 12 + inv.month >= first && inv.year * 12 + inv.month <= last)
    .sort((a, b) => (a.year - b.year) || (a.month - b.month))
}

/** The approved quotes that pay an invoice (those covering its month), newest first. */
export const invoiceQuotes = (inv, quotes) => (quotes || [])
  .filter((x) => x.status === 'accepted' && x.studentId === inv.studentId && x.from && x.to &&
    monthNo(x.from) <= inv.year * 12 + inv.month && monthNo(x.to) >= inv.year * 12 + inv.month)
  .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))

/** Money recorded on a quote. */
export const quotePaid = (x) => round((x.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0))

/**
 * Where a quote stands: 'draft' (made, not sent), 'awaiting' (sent, or
 * accepted and not paid in full), 'received' (paid in full) or 'declined'.
 * Returns { key, label, badge }.
 */
export function quoteState(x) {
  const key = x.status === 'declined' ? 'declined'
    : quotePaid(x) > 0 && quotePaid(x) >= round(x.total || 0) ? 'received'
      : x.status === 'draft' ? 'draft'
        : x.status === 'accepted' && round(x.total || 0) === 0 ? 'received'
          : 'awaiting'
  return { key, ...QUOTE_STATES[key] }
}

/**
 * A quote's money in lessons, on `today`: how many of its lessons the
 * payments cover (earliest first), how many of those are still to come, the
 * prepaid balance remaining (paid, less the paid lessons already past) and
 * what's still owed on it.
 */
export function quoteProgress(x, today) {
  const on = (x.lessons || []).filter((l) => l.on).sort((a, b) => a.date.localeCompare(b.date))
  const n = on.length || Number(x.lessonCount) || 0
  const paid = quotePaid(x)
  const perLesson = n ? (x.total || 0) / n : 0
  const paidFor = perLesson > 0 ? Math.min(n, Math.floor(paid / perLesson + 1e-6)) : (x.status === 'accepted' ? n : 0)
  const past = on.length ? on.slice(0, paidFor).filter((l) => l.date < today).length : 0
  return {
    paidFor,
    left: paidFor - past,
    balance: round(Math.max(0, paid - perLesson * past)),
    owed: x.status === 'declined' ? 0 : round(Math.max(0, (x.total || 0) - paid))
  }
}

export const DEFAULT_QUOTE_VALID_DAYS = 14

export const DEFAULT_QUOTE_MESSAGE =
  "Hi {parent}, please find attached the quote for {student}'s maths lessons ({period}). The total is {total}.\n\nLet me know if you'd like to go ahead.\n{business}"

export const QUOTE_PLACEHOLDERS = [
  { key: '{parent}', label: "Parent's first name" },
  { key: '{student}', label: "Student's name" },
  { key: '{period}', label: 'Quote period' },
  { key: '{total}', label: 'Quote total' },
  { key: '{business}', label: 'Your business name' }
]

export function fillQuoteMessage(template, quote, settings) {
  const values = {
    '{parent}': quote.accountable?.name || '',
    '{student}': quote.studentName || '',
    '{period}': quotePeriodLabel(quote),
    '{total}': formatCurrency(quote.total),
    '{business}': settings?.billing?.businessName || ''
  }
  return (template || DEFAULT_QUOTE_MESSAGE)
    .replace(/\{(parent|student|period|total|business)\}/g, (m) => values[m])
    .trim()
}

export const quotePeriodLabel = (q) => (q.periodName ? `${q.periodName}: ` : '') + `${formatDate(q.from)} – ${formatDate(q.to)}`

export const quoteFileName = (q) => `Quote ${q.number || ''} - ${q.studentName}.pdf`.replace(/\s+/g, ' ')

// ---------- Billing plans ----------

export const isPrepaid = (student) => student?.billingPlan === 'prepaid'

/**
 * The bursary on a student, or null: the percentage it covers and the
 * sponsoring company's details, which go on the sponsor's copy of quotes
 * and invoices.
 */
export function studentBursary(student) {
  const b = student?.bursary || {}
  const p = Number(b.percent) || 0
  return p > 0 ? { ...EMPTY_SPONSOR, ...b, percent: Math.min(100, p), sponsor: b.sponsor || '' } : null
}
export const EMPTY_SPONSOR = { sponsor: '', contactName: '', email: '', phone: '', address: '', reference: '' }

/** The bursary part of a total, for the sponsor's copy. */
export const bursaryShare = (lines) => -round((lines || []).filter((l) => l.kind === 'bursary').reduce((s, l) => s + l.amount, 0))

/**
 * The automatic lines a student's billing plan adds to an invoice: the
 * bursary (a percentage of the lessons) then, for prepaid students, the
 * prepay discount on what's left. `spec` is what the plan said when the
 * invoice was first locked, so a paid invoice keeps its percentages.
 * Each line is { kind, label, percent, amount } with a negative amount.
 */
export function planLines(lessonsTotal, spec) {
  const lines = []
  let left = lessonsTotal
  if (spec?.bursaryPercent > 0) {
    const amount = round(lessonsTotal * Math.min(100, spec.bursaryPercent) / 100)
    lines.push({ kind: 'bursary', label: `Bursary (${spec.bursaryPercent}%)${spec.sponsor ? ` – ${spec.sponsor}` : ''}`, percent: spec.bursaryPercent, amount: -amount })
    left -= amount
  }
  if (spec?.discountPercent > 0) {
    const amount = round(left * Math.min(100, spec.discountPercent) / 100)
    lines.push({ kind: 'prepayDiscount', label: `Discount (${spec.discountPercent}%)`, percent: spec.discountPercent, amount: -amount })
  }
  return lines
}

/** What a student's plan says right now, for planLines. */
export function planSpec(student) {
  const bursary = studentBursary(student)
  const discount = isPrepaid(student) ? Math.min(100, Math.max(0, Number(student.prepayDiscount) || 0)) : 0
  return { bursaryPercent: bursary?.percent || 0, sponsor: bursary?.sponsor || '', discountPercent: discount }
}

/** The spec an invoice's saved plan lines were built from. */
export function specFromLines(lines) {
  const b = (lines || []).find((l) => l.kind === 'bursary')
  const d = (lines || []).find((l) => l.kind === 'prepayDiscount')
  const sponsor = b ? (b.label.split(' – ')[1] || '') : ''
  return { bursaryPercent: b?.percent || 0, sponsor, discountPercent: d?.percent || 0 }
}

// ---------- Prepayments ----------

/** Payments recorded on a student's quotes, oldest first, with the quote number. */
export function prepayments(quotes, studentId) {
  return (quotes || [])
    .filter((q) => q.studentId === studentId)
    .flatMap((q) => (q.payments || []).map((p) => ({ ...p, quoteNumber: q.number, quoteId: q.id })))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''))
}

export const PREPAY_REFERENCE = 'Prepayment'
const isAuto = (p) => p.auto === true

/**
 * How much of a prepaid student's money goes on each invoice, as a Map of
 * invoice id -> amount. The pool is everything paid on their quotes plus
 * anything overpaid by hand on invoices, less credit used by hand; it pays
 * invoices oldest first, each up to what it still owes after its other
 * payments. These amounts are saved on the invoice as one automatic
 * "Account credit" payment, so the invoice and the credit maths agree.
 *
 * Quote money only pays invoices from the month the (earliest paid) quote
 * starts: a parent who pays for February's quote sees February paid, and an
 * unpaid January from before they prepaid stays under Outstanding.
 */
export function prepaidAllocations(invoices, quotes, studentId) {
  const mine = (invoices || []).filter((inv) => inv.studentId === studentId)
  const paidQuoteStarts = (quotes || [])
    .filter((q) => q.studentId === studentId && q.from && (q.payments || []).some((p) => Number(p.amount) > 0))
    .map((q) => q.from).sort()
  const firstMonth = paidQuoteStarts.length ? Number(paidQuoteStarts[0].slice(0, 4)) * 12 + Number(paidQuoteStarts[0].slice(5, 7)) - 1 : -Infinity
  const covered = (inv) => inv.year * 12 + inv.month >= firstMonth
  let pool = prepayments(quotes, studentId).reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
  mine.forEach((inv) => {
    const manual = invoicePayments(inv).filter((p) => !isAuto(p))
    const manualPaid = manual.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
    pool += Math.max(0, manualPaid - inv.total)
    manual.forEach((p) => { if (p.method === CREDIT_METHOD) pool -= Number(p.amount) || 0 })
  })
  pool = round(Math.max(0, pool))
  const out = new Map()
  ;[...mine]
    .sort((a, b) => (a.year - b.year) || (a.month - b.month))
    .forEach((inv) => {
      const manualPaid = invoicePayments(inv).filter((p) => !isAuto(p)).reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
      const want = covered(inv) ? round(Math.max(0, Math.min(pool, inv.total - manualPaid))) : 0
      pool = round(pool - want)
      out.set(inv.id, want)
    })
  return out
}

/** An invoice's payments with its automatic prepayment set to `amount` (none when 0). */
export function withPrepayment(inv, amount) {
  const others = invoicePayments(inv).filter((p) => !isAuto(p))
  if (!(amount > 0)) return others
  const date = `${inv.year}-${pad(inv.month + 1)}-01`
  return [...others, { date, method: CREDIT_METHOD, amount, reference: PREPAY_REFERENCE, auto: true }]
}

/** The automatic prepayment currently on an invoice. */
export const autoPrepayment = (inv) => round(invoicePayments(inv).filter(isAuto).reduce((sum, p) => sum + (Number(p.amount) || 0), 0))

/**
 * A student's prepaid money not yet used: quote payments plus overpayments,
 * less all credit used (automatic and by hand).
 */
export function prepaidBalance(invoices, quotes, studentId) {
  let credit = prepayments(quotes, studentId).reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
  ;(invoices || []).forEach((inv) => {
    if (inv.studentId !== studentId) return
    credit += Math.max(0, totalPaid(inv) - inv.total)
    invoicePayments(inv).forEach((p) => { if (p.method === CREDIT_METHOD) credit -= Number(p.amount) || 0 })
  })
  return round(Math.max(0, credit))
}

/**
 * Roughly how many lessons a balance covers, from the price per lesson on
 * the student's latest accepted quote (after bursary and discount). Null
 * when there's no accepted quote to go by.
 */
export function lessonsLeft(balance, quotes, studentId) {
  const q = (quotes || [])
    .filter((x) => x.studentId === studentId && x.status === 'accepted' && x.lessonCount > 0 && x.total > 0)
    .sort((a, b) => (b.acceptedAt || '').localeCompare(a.acceptedAt || ''))[0]
  if (!q) return null
  return Math.floor(round(balance / (q.total / q.lessonCount)) + 0.001)
}

/**
 * Paid lessons a prepaid student still has to come: booked lessons from
 * today on that are on invoices already paid in full, plus about how many
 * more their unused credit covers. This is what "running low" goes by:
 * money already put on this month's invoice still stands for lessons that
 * haven't happened yet. Returns { invoiced, fromCredit, total }; fromCredit
 * is null when there's no accepted quote to price a lesson by.
 */
export function paidLessonsAhead(invoices, quotes, studentId, today) {
  const invoiced = (invoices || [])
    .filter((inv) => inv.studentId === studentId && inv.status === 'paid')
    .reduce((n, inv) => n + (inv.bookedLines || []).filter((b) => !b.removed && b.date >= today).length, 0)
  const fromCredit = lessonsLeft(prepaidBalance(invoices, quotes, studentId), quotes, studentId)
  return { invoiced, fromCredit, total: invoiced + (fromCredit || 0) }
}

export const LOW_BALANCE_LESSONS = 2

/**
 * Next month's quotes are made by themselves from the issue day (the 20th)
 * unless switched off in Settings: the month to make them for, or null.
 */
export function autoQuoteMonth(today, settings) {
  if (settings?.quotes?.autoPrepare === false) return null
  const issueDay = Number(settings?.quotes?.issueDay) || PREPAID_ISSUE_DAY
  const d = parseISO(today)
  if (d.getDate() < issueDay) return null
  const next = new Date(d.getFullYear(), d.getMonth() + 1, 1)
  return monthPeriod(next.getFullYear(), next.getMonth())
}

/** From this day of the month, prepaid students' invoices for next month are made. */
export const PREPAID_ISSUE_DAY = 20

/** Skip dates for a booking made from one quote slot: the slot's lessons that are off. */
export function slotSkipDates(lessons, slotIndex) {
  return lessons.filter((l) => l.slot === slotIndex && !l.on).map((l) => l.date)
}

/** First and last date a slot actually has a lesson (so the booking doesn't start on an off day). */
export function slotRange(lessons, slotIndex) {
  const mine = lessons.filter((l) => l.slot === slotIndex)
  return mine.length ? { startDate: mine[0].date, endDate: mine[mine.length - 1].date } : null
}

export { iso as isoDate }
export const monthStartISO = (year, month) => `${year}-${pad(month + 1)}-01`
