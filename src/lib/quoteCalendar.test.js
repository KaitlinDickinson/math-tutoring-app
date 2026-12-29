// Quotes on the calendar: saving a quote books its lessons (marked "no
// payment yet"), never twice; accepting, editing, declining and deleting.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quoteLessons } from './quotes.js'
import { occursOnDate } from './helpers.js'
import { placeQuote, unplaceQuote, syncQuoteCalendar, confirmedOnAccept, fromQuoteId } from './quoteCalendar.js'

let n = 0
const newId = () => `new${++n}`
const kid = (id, rate = 250) => ({ id, firstName: id, lastName: 'X', hourlyRate: rate })
const quote = (id, studentId, slots, extra = {}) => {
  const q = { id, studentId, status: 'draft', from: '2027-01-01', to: '2027-01-31', slots, skipped: [], included: [], ...extra }
  return { ...q, lessons: quoteLessons(q) }
}
const fridayGroup = { day: 5, startTime: '16:00', endTime: '17:00', rate: 200, mode: 'inPerson', type: 'group', title: "Tuesday 80's" }
const mondays = { day: 1, startTime: '15:00', endTime: '16:00', rate: 250, mode: 'inPerson', type: 'individual', title: '' }
// Apply ops to a list of bookings, the way db.js writes them.
function apply(bookings, ops) {
  let out = bookings.map((b) => ({ ...b }))
  for (const op of ops) {
    if (op.kind === 'create') out.push({ id: op.id, ...op.data })
    if (op.kind === 'delete') out = out.filter((b) => b.id !== op.bookingId)
    if (op.kind === 'join') out = out.map((b) => b.id !== op.bookingId ? b : { ...b, studentIds: [...b.studentIds, op.studentId], fromQuote: { ...(b.fromQuote || {}), [op.studentId]: op.quoteId }, ratesOverride: op.rate == null ? b.ratesOverride : { ...b.ratesOverride, [op.studentId]: op.rate } })
    if (op.kind === 'remove') out = out.map((b) => b.id !== op.bookingId ? b : { ...b, studentIds: b.studentIds.filter((x) => !op.studentIds.includes(x)), fromQuote: Object.fromEntries(Object.entries(b.fromQuote || {}).filter(([k]) => !op.studentIds.includes(k))) })
    if (op.kind === 'update') out = out.map((b) => b.id !== op.bookingId ? b : { ...b, ...op.patch })
  }
  return out
}
const datesOf = (b, from = '2027-01-01', to = '2027-01-31') => {
  const out = []
  for (let d = new Date(from); d.toISOString().slice(0, 10) <= to; d.setDate(d.getDate() + 1)) {
    const iso = d.toISOString().slice(0, 10)
    if (occursOnDate(b, iso)) out.push(iso)
  }
  return out
}

test('a group lesson quoted for three children is one lesson on the calendar', () => {
  const [a, b, c] = [kid('a'), kid('b'), kid('c')]
  let cal = []
  for (const k of [a, b, c]) {
    const r = placeQuote(quote(`q-${k.id}`, k.id, [fridayGroup]), k, cal, newId)
    cal = apply(cal, r.ops)
  }
  assert.equal(cal.length, 1, 'one group lesson, not three')
  const g = cal[0]
  assert.equal(g.title, "Tuesday 80's")
  assert.equal(g.type, 'group')
  assert.deepEqual(g.studentIds, ['a', 'b', 'c'])
  assert.deepEqual(datesOf(g), ['2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29'])
  assert.equal(fromQuoteId(g, 'b'), 'q-b')
})

test('the group already on the calendar is joined, not made again; a child already in it adds nothing', () => {
  const a = kid('a')
  const year = { id: 'grp', type: 'group', title: "Tuesday 80's", startTime: '16:00', endTime: '17:00', repeat: 'weekly', daysOfWeek: [5], startDate: '2027-01-08', endDate: '2027-12-31', studentIds: ['m'], ratesOverride: {} }
  const q = quote('qa', 'a', [fridayGroup])
  const r = placeQuote(q, a, [year], newId)
  // 1 Jan isn't in the group's booking (it starts on the 8th), so only that date gets its own booking.
  assert.deepEqual(r.ops.map((o) => o.kind), ['join', 'create'])
  assert.equal(r.ops[0].bookingId, 'grp')
  assert.equal(r.ops[0].rate, 200)
  assert.deepEqual(datesOf(r.ops[1].data), ['2027-01-01'])
  const cal = apply([year], r.ops)
  assert.equal(placeQuote(q, a, cal, newId).ops.length, 0, 'placing again changes nothing')
  assert.equal(syncQuoteCalendar(q, a, cal, newId).ops.length, 0, 'saving again changes nothing')
})

test('individual lessons: only the dates the child doesn\'t have yet are booked', () => {
  const a = kid('a')
  const dec = { id: 'old', type: 'individual', title: '', startTime: '15:00', endTime: '16:00', repeat: 'weekly', daysOfWeek: [1], startDate: '2026-10-05', endDate: '2027-01-11', studentIds: ['a'], ratesOverride: {} }
  const r = placeQuote(quote('qa', 'a', [mondays]), a, [dec], newId)
  assert.equal(r.ops.length, 1)
  assert.deepEqual(datesOf(r.ops[0].data), ['2027-01-18', '2027-01-25'])
  assert.equal(r.ops[0].data.fromQuote.a, 'qa')
})

test('editing the quote moves its lessons; declining or deleting takes them off', () => {
  const [a, b] = [kid('a'), kid('b')]
  const qa = quote('qa', 'a', [fridayGroup, mondays])
  let cal = apply([], placeQuote(qa, a, [], newId).ops)
  cal = apply(cal, placeQuote(quote('qb', 'b', [fridayGroup]), b, cal, newId).ops)
  assert.equal(cal.length, 2)

  // Marisa leaves out 25 Jan and moves the group to Thursdays.
  const edited = quote('qa', 'a', [{ ...fridayGroup, day: 4 }, mondays], { skipped: ['1|2027-01-25'] })
  cal = apply(cal, syncQuoteCalendar(edited, a, cal, newId).ops)
  const friday = cal.find((x) => x.daysOfWeek[0] === 5)
  assert.deepEqual(friday.studentIds, ['b'], 'a left the Friday group; b stays')
  const monday = cal.find((x) => x.daysOfWeek[0] === 1)
  assert.deepEqual(datesOf(monday), ['2027-01-04', '2027-01-11', '2027-01-18'])
  assert.ok(cal.find((x) => x.daysOfWeek[0] === 4 && x.studentIds.includes('a')))

  // Declined: everything of quote qa comes off; b's group stays.
  cal = apply(cal, unplaceQuote({ ...edited, status: 'declined' }, cal).ops)
  assert.equal(cal.length, 1)
  assert.deepEqual(cal[0].studentIds, ['b'])
})

test('accepting: the bookings the quote made are the child\'s for good', () => {
  const a = kid('a')
  const q = quote('qa', 'a', [fridayGroup])
  const cal = apply([], placeQuote(q, a, [], newId).ops)
  assert.deepEqual(confirmedOnAccept(q, 'a', cal), [{ bookingId: cal[0].id, studentId: 'a' }])
  // An accepted quote is never put on (or taken off) the calendar by this.
  assert.equal(placeQuote({ ...q, status: 'accepted' }, a, [], newId).ops.length, 0)
  assert.equal(unplaceQuote({ ...q, status: 'accepted' }, cal).ops.length, 0)
})

import { quoteMark } from './quoteCalendar.js'

test('calendar marks: accepted, no payment yet, or (prepaid) not on a quote', () => {
  const anna = { ...kid('anna', 130), billingPlan: 'prepaid', prepaidFrom: '2027-01-01' }
  const mon = { id: 'm', type: 'individual', startTime: '15:00', endTime: '16:00', repeat: 'weekly', daysOfWeek: [1], startDate: '2027-01-04', endDate: '2027-02-22', studentIds: ['anna'] }
  const q = quote('qa', 'anna', [{ ...mondays, rate: 130 }], { number: 'Q2701' })
  assert.equal(q.lessons.filter((l) => l.on).length, 4, '4 Mondays in January')
  assert.equal(quoteMark(mon, anna, '2027-01-11', [q]).label, 'No payment yet')
  assert.equal(quoteMark(mon, anna, '2027-01-11', [{ ...q, status: 'accepted' }]).label, 'Accepted')
  assert.equal(quoteMark(mon, anna, '2027-02-01', [{ ...q, status: 'accepted' }]).label, 'Not on a quote', 'February isn’t quoted yet')
  assert.equal(quoteMark(mon, anna, '2027-01-11', [{ ...q, status: 'declined' }]).label, 'Not on a quote')
  assert.equal(quoteMark(mon, { ...anna, billingPlan: 'monthly' }, '2027-02-01', []), null, 'monthly payers: no mark')
})

import { deleteQuoteOps } from './quoteCalendar.js'

const lessonsOf = (cal, sid, from = '2026-12-01', to = '2027-12-31') =>
  cal.filter((b) => b.studentIds.includes(sid)).flatMap((b) => datesOf(b, from, to)).sort()

test('deleting a quote takes the child off its lessons from today, and nothing else', () => {
  const kari = kid('kari')
  // Booked first: Kari's own Mondays for January and February.
  const own = { id: 'own', type: 'individual', title: '', startTime: '15:00', endTime: '16:00', repeat: 'weekly', daysOfWeek: [1], startDate: '2027-01-04', endDate: '2027-02-22', studentIds: ['kari'], ratesOverride: {} }
  const q = quote('qk', 'kari', [mondays])
  // Deleted on 10 January: the 4th has been and stays; February stays.
  const r = deleteQuoteOps(q, [own], '2027-01-10', newId)
  assert.equal(r.count, 3)
  const cal = apply([own], r.ops)
  assert.deepEqual(lessonsOf(cal, 'kari', '2027-01-01', '2027-02-28'), ['2027-01-04', '2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22'])

  // A booking with only the quote's lessons goes altogether.
  const janOnly = { ...own, endDate: '2027-01-25' }
  assert.deepEqual(apply([janOnly], deleteQuoteOps(q, [janOnly], '2026-12-29', newId).ops), [])
})

test('deleting a quote: the child leaves the group for just those dates; the group stays one lesson', () => {
  const [a, c] = [kid('a'), kid('c')]
  // The group booked first for the year, from December.
  const year = { id: 'grp', type: 'group', title: "Tuesday 80's", startTime: '16:00', endTime: '17:00', repeat: 'weekly', daysOfWeek: [5], startDate: '2026-12-04', endDate: '2027-03-26', studentIds: ['a', 'c', 'm'], ratesOverride: { c: 200 } }
  const q = quote('qc', 'c', [fridayGroup])
  const r = deleteQuoteOps(q, [year], '2026-12-29', newId)
  assert.equal(r.count, 5)
  const cal = apply([year], r.ops)
  assert.equal(cal.length, 3, 'December, January, February to March')
  assert.deepEqual(lessonsOf(cal, 'c').filter((d) => d.startsWith('2027-01')), [], 'c is off every January Friday')
  assert.ok(lessonsOf(cal, 'c').includes('2026-12-04'), 'past lessons stay')
  assert.ok(lessonsOf(cal, 'c').includes('2027-02-05'), 'February stays')
  assert.deepEqual(lessonsOf(cal, 'a'), lessonsOf([year], 'a'), 'everyone else keeps every lesson')
  // Never two group lessons on one date.
  const all = cal.flatMap((b) => datesOf(b, '2026-12-01', '2027-03-31'))
  assert.equal(all.length, new Set(all).size)
  assert.equal(cal.find((b) => b.id === 'grp').endDate, '2026-12-25', 'the booking with the past sign-ins keeps its id')
  assert.equal(cal.find((b) => b.startDate === '2027-01-01').ratesOverride.c, undefined)

  // A group the (unaccepted) quote joined: the child leaves it altogether.
  const joined = apply([year], [{ kind: 'remove', bookingId: 'grp', studentIds: ['c'] }])
  const placed = placeQuote(q, c, joined, newId)
  const afterDelete = apply(apply(joined, placed.ops), deleteQuoteOps(q, apply(joined, placed.ops), '2026-12-29', newId).ops)
  assert.deepEqual(lessonsOf(afterDelete, 'c'), [])
  assert.deepEqual(lessonsOf(afterDelete, 'a'), lessonsOf([year], 'a'))
  void a
})
