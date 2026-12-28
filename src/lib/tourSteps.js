// The "Take a tour" walkthrough of the 2027 changes. Each step opens a page
// (`path`) and points at the part of it marked data-tour="<target>"; with no
// target, or if that part isn't on screen (no students yet, say), the pop-up
// sits in the middle instead. Written for the person using the site, not a
// developer.

// Bump this when the tour changes, so it's offered again once.
export const TOUR_VERSION = '2027-quotes'

export const TOUR_STEPS = [
  {
    path: '/admin/students',
    title: "What's new for 2027",
    body: "You can now send parents a quote to pay in advance, bill prepaid students a month ahead, and handle bursaries. This short tour shows you where everything is. It takes about two minutes, and you can leave it at any time."
  },
  {
    path: '/admin/students',
    target: 'nav-billing',
    title: 'Everything about money is under Billing',
    body: 'Invoices have moved here, next to two new pages: Quotes and Statements. The number next to Billing shows how many quotes are waiting for a parent to reply.'
  },
  {
    path: '/admin/settings',
    target: 'tab-quotes',
    title: 'Start here, once a year',
    body: "Open Quotes & terms and type in the school term dates and any days you're closed (school holidays, exam breaks, your leave). Public holidays are already filled in for you. Quotes then leave all of these days out automatically."
  },
  {
    path: '/admin/students',
    target: 'student-quote',
    title: 'Make a quote for any student',
    body: "Press Quote on a student's row. Their parent, rate and bursary are filled in for you, so you only choose the term and the days of the week."
  },
  {
    path: '/admin/students',
    target: 'student-name',
    title: 'Everything about one student',
    body: "Click a student's name to see their lessons, what they've paid or owe, and their latest invoice and quote, with buttons to go straight to each one."
  },
  {
    path: '/admin/students',
    target: 'student-edit',
    title: 'Prepaid and bursaries live on the student',
    body: "In Edit, the Billing plan section is where a student is Monthly or Prepaid, and where you tick that they have a bursary and type in the sponsor company's details. You only enter these once: quotes and invoices pick them up from here."
  },
  {
    path: '/admin/students/registrations',
    target: 'tab-registrations',
    title: 'New registrations go straight to a quote',
    body: 'When you approve a registration, use Approve & make quote. The new student is saved and their quote opens straight away, already filled in.'
  },
  {
    path: '/admin/billing/quotes',
    target: 'new-quote',
    title: 'Making a quote',
    body: "Press + New quote and work down the steps: who it's for, which term (one tap), which days each week, then check the dates. Tap a date to leave it out. The preview on the right is exactly what the parent will see."
  },
  {
    path: '/admin/billing/quotes',
    target: 'quotes-table',
    title: 'Sending and accepting',
    body: "Open a quote to send it on WhatsApp or download the PDF. When the parent says yes, press Accept. In one step this puts their lessons on the calendar, makes them a prepaid student and records their payment if they've paid."
  },
  {
    path: '/admin/billing/quotes',
    target: 'prepaid-students',
    title: 'Keep an eye on prepaid students',
    body: "This list shows how many paid lessons each prepaid student still has to come. When it says “running low”, press Top-up quote to send the next one. “Waiting for payment” means they haven't paid yet."
  },
  {
    path: '/admin/billing/invoices',
    target: 'invoices-table',
    title: 'Prepaid invoices make themselves',
    body: "From the 20th of each month, prepaid students get next month's invoice for their booked lessons, due on the 1st. If they've paid in advance it's marked paid automatically. Look for the blue Prepaid label."
  },
  {
    path: '/admin/billing/invoices',
    target: 'invoices-table',
    title: 'When a parent cancels in time',
    body: 'If a parent lets you know at least 12 hours ahead, press the pencil on their invoice and untick that lesson. The money carries over to next month. As in your terms, a prepaid student is still charged at least 3 lessons a month.'
  },
  {
    path: '/admin/billing/invoices',
    target: 'invoices-table',
    title: 'Bursary invoices for the sponsor',
    body: "For a student with a bursary, open their invoice or quote and switch between Parent and Sponsor at the top. The sponsor's copy is addressed to the company and asks for the bursary part only."
  },
  {
    path: '/admin/billing/statements',
    target: 'statements',
    title: 'Statements',
    body: "Choose a student and the months to see everything in one place: lessons, bursaries, payments in advance and payments received. Download it as a PDF to send to the parent."
  },
  {
    path: '/admin/billing/statements',
    target: 'tour-button',
    title: "That's it!",
    body: 'You can take this tour again any time from the Take a tour button at the bottom of the menu.'
  }
]
