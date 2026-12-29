// The "Take a tour" walkthrough of prepaid lessons, in the order Marisa
// works. Like booking seats: book the lessons, send the price, the parent
// pays, then the student attends.
// Each step opens a page (`path`) and points at the part of it marked
// data-tour="<target>"; with no target, or if that part isn't on screen (no
// students yet, say), the pop-up sits in the middle instead. One sentence
// each, for the person using the site.

// Bump this when the tour changes, so it's offered again once.
export const TOUR_VERSION = '2027-seats'

export const TOUR_STEPS = [
  {
    path: '/admin/students',
    title: 'Prepaid lessons',
    body: 'Think of it like booking seats: book the lessons, send the price, the parent pays, then the student attends.'
  },
  {
    path: '/admin/students',
    target: 'student-edit',
    title: '1. Once per student',
    body: 'Open the student’s profile, set them to Prepaid and check their hourly rate.'
  },
  {
    path: '/admin/calendar',
    target: 'add-booking',
    title: '2. Book the lessons',
    body: 'Every month, tap + Add booking. Choose individual or group, the date and time, and whether it repeats weekly. For a class, pick the saved group.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'new-quote',
    title: '3. Make the quote',
    body: 'Tap + New quote and pick the student. Their booked lessons are filled in and the price is worked out.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'quotes-table',
    title: '4. Check it and send it',
    body: 'Make sure the dates and total are right, save, then send it to the parent on WhatsApp.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'quotes-table',
    title: '5. The parent pays',
    body: 'When the EFT is in the bank, tap Accept on the quote and enter the amount from the proof of payment.'
  },
  {
    path: '/admin/calendar',
    target: 'nav-attendance',
    title: '6. The student attends',
    body: 'They sign in at each lesson, and it comes off what they’ve paid. The calendar shows Accepted or No payment yet next to each name.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'prepare-quotes',
    title: 'A group or a busy month',
    body: 'Book a class once; each parent still gets their own quote. Prepare monthly quotes makes them all from the calendar in one go.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'tour-button',
    title: 'That’s it',
    body: 'Example: Anna has 4 Monday lessons in January at R130, so her quote is R520. Take this tour again any time from here.'
  }
]
