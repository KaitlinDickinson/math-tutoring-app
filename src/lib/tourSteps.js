// The "Take a tour" walkthrough of the 2027 changes, in the order Marisa
// works: set up the year, quote, send, accept, then each month's invoice.
// Each step opens a page (`path`) and points at the part of it marked
// data-tour="<target>"; with no target, or if that part isn't on screen (no
// students yet, say), the pop-up sits in the middle instead. One sentence
// each, for the person using the site.

// Bump this when the tour changes, so it's offered again once.
export const TOUR_VERSION = '2027-simple'

export const TOUR_STEPS = [
  {
    path: '/admin/students',
    title: 'New for 2027',
    body: 'Quotes and paying in advance, in the order you’ll use them.'
  },
  {
    path: '/admin/settings',
    target: 'tab-quotes',
    title: '1. Set up the year',
    body: 'Once a year, add the term dates and closed days here so quotes count the right lessons.'
  },
  {
    path: '/admin/students',
    target: 'student-quote',
    title: '2. Make a quote',
    body: 'Press Quote next to the student, then pick the term and their lesson days.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'quotes-table',
    title: '3. Send it',
    body: 'Open the quote and send it to the parent on WhatsApp.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'quotes-table',
    title: '4. The parent says yes',
    body: 'Open the quote and press Accept. The lessons go on the calendar.'
  },
  {
    path: '/admin/billing/invoices',
    target: 'invoices-table',
    title: '5. Every month',
    body: 'From the 20th, next month’s invoice is here. Send it, and press Mark paid when the money comes in.'
  },
  {
    path: '/admin/billing/invoices',
    target: 'tour-button',
    title: 'That’s it',
    body: 'Take this tour again any time from here.'
  }
]
