import { useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { auth } from './firebase'
import { ensureAdminAccess, listenRegistrations, listenQuotes } from './lib/db'
import { quoteState } from './lib/quotes'
import { loadPdfMaker, isOutdated, OUTDATED_EVENT } from './lib/appUpdate'
import Kiosk from './pages/Kiosk'
import AdminLogin from './pages/AdminLogin'
import Students from './pages/Students'
import CalendarPage from './pages/CalendarPage'
import Attendance from './pages/Attendance'
import Invoices from './pages/Invoices'
import Settings from './pages/Settings'
import Register from './pages/Register'
import Tour, { TourInvite, tourSeen, markTourSeen } from './components/Tour'
import './components/registration/registration.css'

function useAuthUser() {
  const [user, setUser] = useState(undefined) // undefined = loading
  useEffect(() => onAuthStateChanged(auth, setUser), [])
  return user
}

// undefined = still checking, true/false = whether this login is on the
// Settings > Users list (firestore.rules enforces the same thing).
function useAdminAccess(user) {
  const [access, setAccess] = useState(undefined)
  useEffect(() => {
    if (!user) return
    let cancelled = false
    ensureAdminAccess(user.email || '')
      .then((ok) => { if (!cancelled) setAccess(ok) })
      .catch(() => { if (!cancelled) setAccess(false) })
    return () => { cancelled = true }
  }, [user])
  return access
}

// How many registrations are waiting for approval, for the menu badge.
function useNewRegistrationCount(enabled) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!enabled) return
    return listenRegistrations((list) => setCount(list.filter((r) => r.status === 'new').length), () => setCount(0))
  }, [enabled])
  return count
}

// Quotes awaiting payment (sent, or accepted and not paid in full), for the menu badge.
function useOpenQuoteCount(enabled) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!enabled) return
    return listenQuotes((list) => setCount(list.filter((q) => quoteState(q).key === 'awaiting').length), () => setCount(0))
  }, [enabled])
  return count
}

function AdminLayout({ children }) {
  const user = useAuthUser()
  const access = useAdminAccess(user)
  const navigate = useNavigate()
  const [navOpen, setNavOpen] = useState(false)
  // The guided tour of the 2027 changes: offered once, then from the menu.
  const [touring, setTouring] = useState(false)
  const [invite, setInvite] = useState(() => !tourSeen())
  const newRegistrations = useNewRegistrationCount(!!user && access === true)
  const openQuotes = useOpenQuoteCount(!!user && access === true)
  // Load the PDF maker straight after login, so a tab that's already open
  // can still make PDFs after a new version is deployed.
  useEffect(() => { if (user && access === true) loadPdfMaker().catch(() => {}) }, [user, access])
  // A newer version was deployed since this tab opened: offer a refresh.
  const [outdated, setOutdated] = useState(isOutdated)
  useEffect(() => {
    const on = () => setOutdated(true)
    window.addEventListener(OUTDATED_EVENT, on)
    return () => window.removeEventListener(OUTDATED_EVENT, on)
  }, [])

  if (user === undefined) return <div className="empty-state">Loading…</div>
  if (!user) return <Navigate to="/admin/login" replace />
  if (access === undefined) return <div className="empty-state">Loading…</div>
  if (!access) return <NoAccess email={user.email} />

  const links = [
    {
      to: '/admin/students',
      label: 'Students',
      count: newRegistrations,
      children: [
        { to: '/admin/students', label: 'Students', end: true },
        { to: '/admin/students/registrations', label: 'Registrations', count: newRegistrations },
        { to: '/admin/students/groups', label: 'Groups' }
      ]
    },
    { to: '/admin/calendar', label: 'Calendar' },
    { to: '/admin/attendance', label: 'Attendance' },
    {
      to: '/admin/billing',
      label: 'Billing',
      count: openQuotes,
      children: [
        { to: '/admin/billing/invoices', label: 'Invoices' },
        { to: '/admin/billing/quotes', label: 'Quotes', count: openQuotes },
        { to: '/admin/billing/statements', label: 'Statements' }
      ]
    },
    { to: '/admin/settings', label: 'Settings' }
  ]

  // Leave the admin pages before signing out, so the "not logged in" guard
  // above doesn't bounce us to /admin/login on the way to the kiosk.
  const handleLogout = async (e) => {
    e.preventDefault()
    navigate('/', { replace: true })
    await signOut(auth)
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">The Ledger<span>Tutoring admin</span></div>
        <nav>
          <NavItems links={links} />
        </nav>
        <div className="sidebar-footer">
          <button type="button" className="tour-button" data-tour="tour-button" onClick={() => { setInvite(false); setTouring(true) }}>
            <span aria-hidden="true">?</span> Take a tour
          </button>
          <button className="btn btn-outline btn-block" style={{ color: '#dbe1ee', borderColor: 'rgba(255,255,255,0.25)' }} onClick={handleLogout}>
            Log out
          </button>
        </div>
      </aside>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="mobile-bar">
          <div className="brand">The Ledger</div>
          <button onClick={() => setNavOpen((v) => !v)}>Menu</button>
        </div>
        <div className={`mobile-nav ${navOpen ? 'open' : ''}`}>
          <NavItems links={links} onNavigate={() => setNavOpen(false)} />
          <a href="#" onClick={(e) => { e.preventDefault(); setNavOpen(false); setInvite(false); setTouring(true) }}>Take a tour</a>
          <a href="#" onClick={handleLogout}>Log out</a>
        </div>
        <main className="main-content">
          {outdated && (
            <div className="update-bar" role="status">
              <span><strong>The Ledger has been updated.</strong> Refresh the page to keep everything working (PDFs included).</span>
              <button type="button" className="btn btn-accent btn-sm" onClick={() => window.location.reload()}>Refresh</button>
            </div>
          )}
          {children}
        </main>
      </div>
      {touring && <Tour onClose={() => setTouring(false)} />}
      {invite && !touring && (
        <TourInvite
          onStart={() => { setInvite(false); setTouring(true) }}
          onDismiss={() => { markTourSeen(); setInvite(false) }}
        />
      )}
    </div>
  )
}

// Menu links; a section with sub-pages shows them indented underneath.
// The section heading stays lit while you're on any of its sub-pages, and the
// sub-page you're on gets the full highlight.
function NavItems({ links, onNavigate }) {
  const { pathname } = useLocation()
  return links.map((l) => (
    l.children ? (
      <div key={l.to} className="nav-section" data-tour={`nav-${l.label.toLowerCase()}`}>
        <NavLink to={l.children[0].to} end={false} className={() => (pathname.startsWith(l.to) ? 'section-active' : '')} onClick={onNavigate}>
          {l.label}{l.count > 0 && <span className="nav-count" aria-label={`${l.count} waiting`}>{l.count}</span>}
        </NavLink>
        <div className="nav-sub">
          {l.children.map((c) => (
            <NavLink key={c.to} to={c.to} end={c.end} className={({ isActive }) => (isActive ? 'active' : '')} onClick={onNavigate}>
              {c.label}{c.count > 0 && <span className="nav-count" aria-label={`${c.count} new`}>{c.count}</span>}
            </NavLink>
          ))}
        </div>
      </div>
    ) : (
      <NavLink key={l.to} to={l.to} className={({ isActive }) => (isActive ? 'active' : '')} onClick={onNavigate}>
        {l.label}
      </NavLink>
    )
  ))
}

function NoAccess({ email }) {
  const navigate = useNavigate()
  const handleLogout = async () => {
    navigate('/', { replace: true })
    await signOut(auth)
  }
  return (
    <div className="kiosk">
      <div className="kiosk-body" style={{ maxWidth: 420 }}>
        <div className="kiosk-header">
          <h1>No admin access</h1>
          <p>{email} isn't on the list of people allowed into the admin side. Ask an existing admin to add you under Settings &gt; Users.</p>
        </div>
        <button className="btn btn-accent btn-block" onClick={handleLogout}>Log out</button>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Kiosk />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin" element={<Navigate to="/admin/students" replace />} />
        <Route path="/admin/students" element={<AdminLayout><Students /></AdminLayout>} />
        <Route path="/register" element={<Register />} />
        <Route path="/admin/students/registrations" element={<AdminLayout><Students /></AdminLayout>} />
        <Route path="/admin/students/groups" element={<AdminLayout><Students /></AdminLayout>} />
        <Route path="/admin/calendar" element={<AdminLayout><CalendarPage /></AdminLayout>} />
        <Route path="/admin/attendance" element={<AdminLayout><Attendance /></AdminLayout>} />
        <Route path="/admin/invoices" element={<Navigate to="/admin/billing/invoices" replace />} />
        <Route path="/admin/billing" element={<Navigate to="/admin/billing/invoices" replace />} />
        <Route path="/admin/billing/invoices" element={<AdminLayout><Invoices /></AdminLayout>} />
        <Route path="/admin/billing/quotes" element={<AdminLayout><Invoices /></AdminLayout>} />
        <Route path="/admin/billing/statements" element={<AdminLayout><Invoices /></AdminLayout>} />
        <Route path="/admin/settings" element={<AdminLayout><Settings /></AdminLayout>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
