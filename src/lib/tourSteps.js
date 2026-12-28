// The "Take a tour" walkthrough of the 2027 changes. Each step opens a page
// (`path`) and points at the part of it marked data-tour="<target>"; with no
// target, or if that part isn't on screen (no students yet, say), the pop-up
// sits in the middle instead. Kept short on purpose: where things are, in
// one sentence each, for the person using the site.

// Bump this when the tour changes, so it's offered again once.
export const TOUR_VERSION = '2027-quotes'

export const TOUR_STEPS = [
  {
    path: '/admin/students',
    title: 'New for 2027',
    body: 'Quotes, paying in advance and bursaries. Here’s where to find them.'
  },
  {
    path: '/admin/settings',
    target: 'tab-quotes',
    title: 'Once a year',
    body: 'Add the term dates and any closed days here.'
  },
  {
    path: '/admin/students',
    target: 'student-quote',
    title: 'Make a quote',
    body: 'Press Quote on any student. Their details fill in for you.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'quotes-table',
    title: 'When the parent says yes',
    body: 'Open the quote and press Accept. The lessons go on the calendar and the payment is recorded.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'prepaid-students',
    title: 'Who needs a top-up',
    body: 'Prepaid students running low show here.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'tour-button',
    title: 'That’s it',
    body: 'Take this tour again any time from here.'
  }
]
