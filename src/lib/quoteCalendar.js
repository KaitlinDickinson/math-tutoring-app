import { format, parseISO, addDays } from 'date-fns'
import { occursOnDate } from './helpers.js'
import { isPrepaid } from './quotes.js'

// Lessons are normally booked on the calendar first and the quote is made
// from them. A lesson that's on a quote but not booked yet is put on the
// calendar when the quote is saved, so every lesson is in both places, and
// never twice: dates the child already has a lesson at that time are left
// alone, and a group lesson already on the calendar is joined instead of
// making a second one. Where a quote put a child on a booking, the booking
// says so in `fromQuote` ({ [studentId]: quoteId }), so editing the quote
// moves them and deleting or declining it takes them off again. Accepting
// the quote makes the lessons the child's for good (the mark is cleared).
//
// Everything here only works out what to write (`ops`), so it can be
// tested; db.js writes it. Ops: { kind: 'create', id, data } |
// { kind: 'join', bookingId, studentId, quoteId, rate } |
// { kind: 'remove', bookingId, studentIds } | { kind: 'delete', bookingId } |
// { kind: 'update', bookingId, patch }.

const iso = (d) => format(d, 'yyyy-MM-dd')

/** The (not yet accepted) quote that put this child on this booking, or null. */
export const fromQuoteId = (booking, studentId) => booking?.fromQuote?.[studentId] || null

/** Can this quote be on the calendar (a registered student, not yet accepted or declined)? */
export const placeable = (quote) => !!quote?.id && !!quote.studentId && (quote.status === 'draft' || quote.status === 'sent')

const onDates = (quote, slotIndex) => (quote.lessons || []).filter((l) => l.slot === slotIndex && l.on).map((l) => l.date)
const sameTime = (b, slot) => !b.walkIn && b.startTime === slot.startTime && b.endTime === slot.endTime

/** Every date from `from` to `to` that falls on the same weekday as `from`. */
function weekly(from, to) {
  const out = []
  for (let d = parseISO(from); iso(d) <= to; d = addDays(d, 7)) out.push(iso(d))
  return out
}

/** A weekly booking with exactly these dates (all on one weekday). */
function bookingDates(dates) {
  const sorted = [...dates].sort()
  const startDate = sorted[0]
  const endDate = sorted[sorted.length - 1]
  const want = new Set(sorted)
  return { startDate, endDate, skipDates: weekly(startDate, endDate).filter((d) => !want.has(d)) }
}

const slotFields = (slot, student) => {
  const rate = Number(slot.rate) || 0
  return {
    type: slot.type === 'group' ? 'group' : 'individual',
    mode: slot.mode === 'online' ? 'online' : 'inPerson',
    title: slot.title || '',
    startTime: slot.startTime,
    endTime: slot.endTime,
    repeat: 'weekly',
    daysOfWeek: [Number(slot.day)],
    ratesOverride: rate !== Number(student.hourlyRate) ? { [student.id]: rate } : {}
  }
}

/**
 * Takes a quote's lessons off the calendar where they're no longer on the
 * quote (or all of them: `quote.lessons` empty, or the quote no longer
 * placeable). A booking the quote made for this child alone is trimmed to
 * the quote's dates, or deleted; from a shared booking the child is removed.
 * Returns { ops, bookings } with `bookings` as they'll be afterwards.
 */
export function unplaceQuote(quote, bookings, student = null) {
  const ops = []
  const after = []
  // An accepted quote's lessons are the child's for good.
  if (quote?.status === 'accepted') return { ops, bookings: [...(bookings || [])] }
  const keep = placeable(quote)
  for (const b of bookings || []) {
    const mine = Object.entries(b.fromQuote || {}).filter(([, q]) => q === quote.id).map(([sid]) => sid)
    if (!mine.length) { after.push(b); continue }
    // Dates on the quote this booking still carries, for the quote's student.
    const wanted = keep
      ? (quote.slots || []).flatMap((slot, i) => (sameTime(b, slot) ? onDates(quote, i).filter((d) => occursOnDate(b, d)) : []))
      : []
    const stays = mine.filter((sid) => sid === quote.studentId && wanted.length > 0)
    const leaving = mine.filter((sid) => !stays.includes(sid))
    let next = b
    if (leaving.length) {
      const studentIds = (b.studentIds || []).filter((id) => !leaving.includes(id))
      if (studentIds.length === 0) { ops.push({ kind: 'delete', bookingId: b.id }); continue }
      ops.push({ kind: 'remove', bookingId: b.id, studentIds: leaving })
      next = { ...b, studentIds, fromQuote: Object.fromEntries(Object.entries(b.fromQuote).filter(([sid]) => !leaving.includes(sid))) }
    }
    // The quote's own booking for this child alone: keep its dates to the quote's.
    if (stays.length && b.quoteId === quote.id && next.studentIds?.length === 1) {
      const slot = (quote.slots || []).find((s) => sameTime(b, s) && b.daysOfWeek?.includes(Number(s.day)))
      const dates = bookingDates(wanted)
      const changed = dates.startDate !== b.startDate || dates.endDate !== b.endDate ||
        JSON.stringify([...(b.skipDates || [])].sort()) !== JSON.stringify(dates.skipDates)
      if (changed) {
        ops.push({ kind: 'update', bookingId: b.id, patch: dates })
        next = { ...next, ...dates }
      }
      if (slot && student) {
        const fields = slotFields(slot, student)
        const patch = {}
        if ((b.mode === 'online' ? 'online' : 'inPerson') !== fields.mode) patch.mode = fields.mode
        if ((b.title || '') !== fields.title) patch.title = fields.title
        if ((b.type || 'individual') !== fields.type) patch.type = fields.type
        if (JSON.stringify(b.ratesOverride || {}) !== JSON.stringify(fields.ratesOverride)) patch.ratesOverride = fields.ratesOverride
        if (Object.keys(patch).length) { ops.push({ kind: 'update', bookingId: b.id, patch }); next = { ...next, ...patch } }
      }
    }
    after.push(next)
  }
  return { ops, bookings: after }
}

/**
 * Puts a quote's lessons on the calendar that aren't there yet. `newId`
 * gives the id for a new booking. Returns { ops, bookings } with `bookings`
 * as they'll be afterwards, so several quotes can be placed one after the
 * other without making the same group lesson twice.
 */
export function placeQuote(quote, student, bookings, newId) {
  const ops = []
  let work = [...(bookings || [])]
  if (!placeable(quote) || !student) return { ops, bookings: work }
  ;(quote.slots || []).forEach((slot, i) => {
    let dates = onDates(quote, i)
    if (!dates.length || !slot.startTime || !slot.endTime) return
    // Lessons the child already has at this time aren't booked again.
    const mine = work.filter((b) => sameTime(b, slot) && b.studentIds?.includes(student.id))
    dates = dates.filter((d) => !mine.some((b) => occursOnDate(b, d)))
    if (!dates.length) return
    const rate = Number(slot.rate) || 0

    // A group lesson joins the group's lesson already on the calendar at that
    // time (the one with the group's name first).
    if (slot.type === 'group') {
      for (;;) {
        const lessons = work
          .filter((b) => sameTime(b, slot) && b.type === 'group' && !b.studentIds?.includes(student.id) && dates.some((d) => occursOnDate(b, d)))
          .sort((a, b) => Number(!!slot.title && b.title === slot.title) - Number(!!slot.title && a.title === slot.title))
        const g = lessons[0]
        if (!g) break
        ops.push({ kind: 'join', bookingId: g.id, studentId: student.id, quoteId: quote.id, rate: rate !== Number(student.hourlyRate) ? rate : null })
        work = work.map((b) => (b.id === g.id
          ? { ...b, studentIds: [...(b.studentIds || []), student.id], fromQuote: { ...(b.fromQuote || {}), [student.id]: quote.id } }
          : b))
        dates = dates.filter((d) => !occursOnDate(g, d))
        if (!dates.length) break
      }
      if (!dates.length) return
    }

    // Otherwise a new weekly booking with exactly the dates still missing.
    const data = {
      ...slotFields(slot, student),
      ...bookingDates(dates),
      studentIds: [student.id],
      fromQuote: { [student.id]: quote.id },
      quoteId: quote.id
    }
    const id = newId()
    ops.push({ kind: 'create', id, data })
    work = [...work, { id, ...data }]
  })
  return { ops, bookings: work }
}

/** Brings the calendar in line with a quote: off where it's gone, on where it's missing. */
export function syncQuoteCalendar(quote, student, bookings, newId) {
  const off = unplaceQuote(quote, bookings, student)
  const on = placeQuote(quote, student, off.bookings, newId)
  return { ops: [...off.ops, ...on.ops], bookings: on.bookings }
}

/** Every date a booking takes place on, in order. */
function occurrences(b) {
  const out = []
  const end = b.endDate || b.startDate
  if (!b.startDate || !end) return out
  for (let d = parseISO(b.startDate); iso(d) <= end; d = addDays(d, 1)) if (occursOnDate(b, iso(d))) out.push(iso(d))
  return out
}

const without = (map, sid) => Object.fromEntries(Object.entries(map || {}).filter(([k]) => k !== sid))

/**
 * Deleting a quote with "Also take the lessons off the calendar": the child
 * comes off every lesson on the quote's dates from `today` on, whether the
 * quote put it there or it was booked first. Earlier lessons stay (they may
 * have been attended and billed). Lessons outside the quote's dates are
 * untouched: a booking of the child's own gets those dates skipped; from a
 * shared (group) booking that runs on past the quote, the child is taken out
 * for just those dates by splitting the booking where they leave and come
 * back, so the group is still one lesson on each date.
 * Returns { ops, count } (count: the child's lessons taken off).
 */
export function takeOffCalendar(quote, bookings, today, newId) {
  const sid = quote.studentId
  const ops = []
  if (!sid) return { ops, count: 0 }
  const want = new Set((quote.lessons || []).filter((l) => l.on && l.date >= today).map((l) => `${l.date}|${l.startTime}|${l.endTime}`))
  let count = 0
  for (const b of bookings || []) {
    if (b.walkIn || !b.studentIds?.includes(sid)) continue
    const all = occurrences(b)
    const off = new Set(all.filter((d) => want.has(`${d}|${b.startTime}|${b.endTime}`)))
    if (!off.size) continue
    count += off.size
    if (b.studentIds.length === 1) {
      // Their own booking: skip those dates, or delete it if nothing is left.
      if (all.every((d) => off.has(d))) ops.push({ kind: 'delete', bookingId: b.id })
      else ops.push({ kind: 'update', bookingId: b.id, patch: { skipDates: [...new Set([...(b.skipDates || []), ...off])].sort() } })
      continue
    }
    if (all.every((d) => off.has(d))) { ops.push({ kind: 'remove', bookingId: b.id, studentIds: [sid] }); continue }
    // A shared booking: one piece per run of dates with or without the child.
    const runs = []
    all.forEach((d) => {
      const out = off.has(d)
      const last = runs[runs.length - 1]
      if (last && last.out === out) last.dates.push(d)
      else runs.push({ out, dates: [d] })
    })
    runs.forEach((run, i) => {
      const from = run.dates[0]
      const to = run.dates[run.dates.length - 1]
      const piece = {
        startDate: from,
        endDate: to,
        skipDates: (b.skipDates || []).filter((d) => d >= from && d <= to),
        studentIds: run.out ? b.studentIds.filter((x) => x !== sid) : b.studentIds,
        ratesOverride: run.out ? without(b.ratesOverride, sid) : (b.ratesOverride || {}),
        fromQuote: run.out ? without(b.fromQuote, sid) : (b.fromQuote || {})
      }
      if (b.onlineAbsent) piece.onlineAbsent = b.onlineAbsent.filter((k) => k.slice(0, 10) >= from && k.slice(0, 10) <= to)
      // The first piece keeps the booking (and the sign-ins linked to it).
      if (i === 0) ops.push({ kind: 'update', bookingId: b.id, patch: piece })
      else {
        const { id, ...rest } = b // eslint-disable-line no-unused-vars
        ops.push({ kind: 'create', id: newId(), data: { ...rest, ...piece } })
      }
    })
  }
  return { ops, count }
}

/**
 * Everything "Delete, and take the lessons off the calendar" does: what the
 * quote put on the calendar comes off whole (a group it joined, a booking it
 * made), then the child's other lessons on its dates from today on.
 * `count`: the child's lessons on the quote's dates, from today, now on the
 * calendar (what the confirmation shows).
 */
export function deleteQuoteOps(quote, bookings, today, newId) {
  const count = takeOffCalendar(quote, bookings, today, newId).count
  const added = unplaceQuote({ ...quote, status: 'declined' }, bookings)
  const rest = takeOffCalendar(quote, added.bookings, today, newId)
  return { ops: [...added.ops, ...rest.ops], count }
}

/**
 * Accepting a quote: the bookings it (or an earlier quote not accepted,
 * on the same lessons) put the child on become theirs for good.
 * [{ bookingId, studentId }]
 */
export function confirmedOnAccept(quote, studentId, bookings) {
  const dates = (quote.lessons || []).filter((l) => l.on).map((l) => l.date)
  return (bookings || [])
    .filter((b) => {
      const q = fromQuoteId(b, studentId)
      return q && (q === quote.id || dates.some((d) => occursOnDate(b, d)))
    })
    .map((b) => ({ bookingId: b.id, studentId }))
}

/**
 * What the calendar shows next to a child's name for one lesson: on an
 * accepted quote ("Accepted"), on a quote not accepted yet ("No payment
 * yet"), or, for a prepaid child, on no quote at all ("Not on a quote").
 * Null for children who pay monthly.
 */
export function quoteMark(booking, student, date, quotes) {
  if (!student || booking.walkIn) return null
  const onIt = (quotes || [])
    .filter((q) => q.studentId === student.id && q.status !== 'declined' && q.from <= date && q.to >= date &&
      (q.lessons || []).some((l) => l.on && l.date === date && l.startTime === booking.startTime))
    .sort((a, b) => Number(b.status === 'accepted') - Number(a.status === 'accepted'))[0]
  if (onIt) {
    return onIt.status === 'accepted'
      ? { key: 'accepted', label: 'Accepted', title: `On quote ${onIt.number}, accepted` }
      : { key: 'pending', label: 'No payment yet', title: `On quote ${onIt.number}, not accepted yet` }
  }
  if (isPrepaid(student) && (!student.prepaidFrom || date >= student.prepaidFrom)) {
    return { key: 'none', label: 'Not on a quote', title: 'Prepaid, but this lesson isn’t on any quote yet' }
  }
  return null
}
