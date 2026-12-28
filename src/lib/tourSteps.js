// The "Take a tour" walkthrough of the 2027 changes, in the order Marisa
// works: set up the year, quote, send, accept and record the payment, then
// the invoices that pay themselves and who is running out of lessons.
// Each step opens a page (`path`) and points at the part of it marked
// data-tour="<target>"; with no target, or if that part isn't on screen (no
// students yet, say), the pop-up sits in the middle instead. One sentence
// each, for the person using the site.

// Bump this when the tour changes, so it's offered again once.
export const TOUR_VERSION = '2027-states'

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
    body: 'Once a year, add your closed days here so quotes skip them.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'prepare-quotes',
    title: '2. Make next month’s quotes',
    body: 'Around the 20th, press Prepare monthly quotes. They’re made from the calendar, or last month’s lessons.'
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
    title: '4. The parent pays',
    body: 'When the proof of payment comes in, press Accept and enter the amount. The lessons go on the calendar.'
  },
  {
    path: '/admin/billing/invoices',
    target: 'invoices-table',
    title: '5. Invoices pay themselves',
    body: 'Each month’s invoice is paid from that payment, and shows the prepaid balance remaining.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'quotes-table',
    title: '6. Lessons left',
    body: 'Each quote shows the lessons paid for and the balance left, with a warning at 2 lessons left, then 1.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'tour-button',
    title: 'That’s it',
    body: 'Take this tour again any time from here.'
  }
]
