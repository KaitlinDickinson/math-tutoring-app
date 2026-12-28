import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { listenStudents, addStudent, updateStudent, deleteStudent, bulkUpdateStudents, listenSettings, saveSettings, listenRegistrations, listenRegistrationForms, listenPublicRegistration } from '../lib/db'
import { rolloverUpdates } from '../lib/registration'
import { formatCurrency, exportStudentsCSV, billingPlanLabel } from '../lib/helpers'
import { isPrepaid } from '../lib/quotes'
import StudentSummary from '../components/StudentSummary'
import Modal from '../components/Modal'
import StudentForm from '../components/StudentForm'
import StudentGroups from '../components/StudentGroups'
import RegistrationsTab from '../components/registration/RegistrationsTab'
import RegistrationDetails from '../components/registration/RegistrationDetails'

const COLUMN_DEFS = {
  firstName: { label: 'Name', accessor: (s) => s.firstName || '' },
  lastName: { label: 'Surname', accessor: (s) => s.lastName || '' },
  grade: { label: 'Grade', accessor: (s) => Number(s.grade) || 0, numeric: true },
  studentContact: { label: 'Contact', accessor: (s) => s.studentContact || '' },
  accountable: { label: 'Accountable person', accessor: (s) => `${s.accountable?.name || ''} ${s.accountable?.surname || ''}`.trim() },
  paymentMethod: { label: 'Payment', accessor: (s) => s.paymentMethod || '' },
  hourlyRate: { label: 'Rate', accessor: (s) => Number(s.hourlyRate) || 0, numeric: true },
  // Label and accessor depend on the registration year; filled in below.
  registered: { label: 'Registered', accessor: () => 0, numeric: true }
}
const DEFAULT_COLUMN_ORDER = ['firstName', 'lastName', 'grade', 'studentContact', 'accountable', 'paymentMethod', 'hourlyRate', 'registered']

const isRegistered = (s, year) => (s.registeredYears || []).includes(year)

function renderCell(key, s, regYear, onOpen, first) {
  switch (key) {
    case 'firstName': return <button type="button" className="row-link" data-tour={first ? 'student-name' : undefined} onClick={() => onOpen(s)}>{s.firstName}</button>
    case 'lastName': return <button type="button" className="row-link" onClick={() => onOpen(s)}>{s.lastName}</button>
    case 'grade': return <>
      {s.grade !== undefined && s.grade !== null && s.grade !== '' ? s.grade : <span className="muted">—</span>}
      {s.pendingGrade && <span className="pending-grade">Gr {s.pendingGrade.grade} from {s.pendingGrade.year}</span>}
    </>
    case 'registered': return isRegistered(s, regYear) ? <span className="badge badge-paid">Registered</span> : <span className="badge badge-unpaid">Not yet</span>
    case 'studentContact': return s.studentContact
    case 'accountable': return <>{s.accountable?.name} {s.accountable?.surname}<div className="muted">{s.accountable?.email}</div></>
    case 'paymentMethod': return <>{s.paymentMethod} · {billingPlanLabel(s)}</>
    case 'hourlyRate': return `${formatCurrency(s.hourlyRate)}/hr`
    default: return null
  }
}

export default function Students() {
  const [students, setStudents] = useState([])
  const [settings, setSettings] = useState({})
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [query, setQuery] = useState('')
  const [gradeFilter, setGradeFilter] = useState('all')
  const [sortKey, setSortKey] = useState('lastName')
  const [sortDir, setSortDir] = useState('asc')
  const [columnOrder, setColumnOrder] = useState(DEFAULT_COLUMN_ORDER)
  const [dragKey, setDragKey] = useState(null)
  const [overKey, setOverKey] = useState(null)
  const [modal, setModal] = useState(null) // null | 'add' | student object (edit)
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [registrations, setRegistrations] = useState(null)
  const [regForms, setRegForms] = useState([])
  const [liveFormId, setLiveFormId] = useState(null)
  const [statusFilter, setStatusFilter] = useState('active') // active | archived | all
  const [regFilter, setRegFilter] = useState('all') // all | registered | not
  const [detailsFor, setDetailsFor] = useState(null)
  const [summaryFor, setSummaryFor] = useState(null)
  const [confirmBulkArchive, setConfirmBulkArchive] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)
  // The tab lives in the address (/admin/students or /admin/students/groups)
  // so the sidebar's sub-links and these tabs always agree.
  const location = useLocation()
  const navigate = useNavigate()
  const tab = location.pathname.endsWith('/groups') ? 'groups' : location.pathname.endsWith('/registrations') ? 'registrations' : 'students'
  const setTab = (t) => navigate(t === 'students' ? '/admin/students' : `/admin/students/${t}`)
  const rolloverRan = useRef(false)

  useEffect(() => {
    const u1 = listenStudents(setStudents)
    const u2 = listenSettings((s) => { setSettings(s); setSettingsLoaded(true) })
    const u3 = listenRegistrations(setRegistrations, () => setRegistrations([]))
    const u4 = listenRegistrationForms(setRegForms, () => {})
    const u5 = listenPublicRegistration((p) => setLiveFormId(p.activeFormId || null))
    return () => { u1(); u2(); u3(); u4(); u5() }
  }, [])

  // Restore the admin's saved column order once settings arrive. Unknown keys
  // (an old order referencing a removed column) are dropped, and any new
  // column not yet in a saved order is appended at the end.
  useEffect(() => {
    if (!settingsLoaded) return
    const saved = settings.studentColumnOrder
    if (Array.isArray(saved) && saved.length) {
      const validSaved = saved.filter((k) => DEFAULT_COLUMN_ORDER.includes(k))
      const missing = DEFAULT_COLUMN_ORDER.filter((k) => !validSaved.includes(k))
      setColumnOrder([...validSaved, ...missing])
    }
  }, [settingsLoaded, settings.studentColumnOrder])

  // Bumps every student's grade by one the first time this page is opened in
  // a new calendar year. The very first run just records a baseline year —
  // there's nothing to promote from yet. Students registered ahead for the
  // new year get exactly the grade they registered with instead.
  useEffect(() => {
    if (!settingsLoaded || rolloverRan.current || students.length === 0) return
    rolloverRan.current = true
    const currentYear = new Date().getFullYear()
    const lastYear = settings.gradeRolloverYear
    if (lastYear === currentYear) return
    if (lastYear != null) {
      const updates = rolloverUpdates(students, currentYear)
      if (updates.length > 0) bulkUpdateStudents(updates)
    }
    saveSettings({ gradeRolloverYear: currentYear })
  }, [settingsLoaded, settings.gradeRolloverYear, students])

  const gradeOptions = useMemo(() => {
    const set = new Set(students.map((s) => s.grade).filter((g) => g !== undefined && g !== null && g !== ''))
    return Array.from(set).sort((a, b) => Number(a) - Number(b))
  }, [students])

  // The year the "Registered" column and filter are about: the live
  // registration form's year, else next year.
  const regYear = (regForms.find((f) => f.id === liveFormId) || {}).year || new Date().getFullYear() + 1
  const activeStudents = useMemo(() => students.filter((s) => !s.archived), [students])
  const notRegistered = useMemo(() => activeStudents.filter((s) => !isRegistered(s, regYear)), [activeStudents, regYear])
  const regById = useMemo(() => new Map((registrations || []).map((r) => [r.id, r])), [registrations])
  const columnDefs = useMemo(() => ({
    ...COLUMN_DEFS,
    registered: { label: String(regYear), accessor: (s) => (isRegistered(s, regYear) ? 1 : 0), numeric: true }
  }), [regYear])

  const filtered = useMemo(() => {
    let list = students
    if (statusFilter === 'active') list = list.filter((s) => !s.archived)
    if (statusFilter === 'archived') list = list.filter((s) => s.archived)
    if (regFilter === 'registered') list = list.filter((s) => isRegistered(s, regYear))
    if (regFilter === 'not') list = list.filter((s) => !isRegistered(s, regYear))
    const q = query.trim().toLowerCase()
    if (q) list = list.filter((s) => `${s.firstName} ${s.lastName}`.toLowerCase().includes(q))
    if (gradeFilter !== 'all') list = list.filter((s) => String(s.grade ?? '') === gradeFilter)
    return list
  }, [students, query, gradeFilter, statusFilter, regFilter, regYear])

  const sorted = useMemo(() => {
    const col = columnDefs[sortKey] || columnDefs.lastName
    const arr = [...filtered].sort((a, b) => {
      const av = col.accessor(a)
      const bv = col.accessor(b)
      const cmp = col.numeric ? av - bv : String(av).localeCompare(String(bv), undefined, { sensitivity: 'base' })
      return sortDir === 'asc' ? cmp : -cmp
    })
    return arr
  }, [filtered, sortKey, sortDir, columnDefs])

  const toggleSort = (key) => {
    if (key === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir('asc') }
  }

  const handleDragStart = (key) => (e) => {
    setDragKey(key)
    e.dataTransfer.effectAllowed = 'move'
  }
  const handleDragOver = (key) => (e) => {
    e.preventDefault()
    if (key !== overKey) setOverKey(key)
  }
  const handleDrop = (key) => (e) => {
    e.preventDefault()
    setOverKey(null)
    if (!dragKey || dragKey === key) { setDragKey(null); return }
    const next = [...columnOrder]
    next.splice(next.indexOf(dragKey), 1)
    next.splice(next.indexOf(key), 0, dragKey)
    setColumnOrder(next)
    saveSettings({ studentColumnOrder: next })
    setDragKey(null)
  }
  const handleDragEnd = () => { setDragKey(null); setOverKey(null) }

  const handleAdd = async (data) => { await addStudent(data); setModal(null) }
  const handleEdit = async (data) => { await updateStudent(modal.id, data); setModal(null) }
  const handleDelete = async () => { await deleteStudent(confirmDelete.id); setConfirmDelete(null) }
  const setArchived = (s, archived) => updateStudent(s.id, { archived })
  const bulkArchive = async () => {
    await bulkUpdateStudents(notRegistered.map((s) => ({ id: s.id, data: { archived: true } })))
    setConfirmBulkArchive(false)
  }
  const registerLink = `${window.location.origin}/register`
  const copyRegisterLink = async () => {
    try { await navigator.clipboard.writeText(registerLink); setLinkCopied(true); setTimeout(() => setLinkCopied(false), 2000) } catch { window.prompt('Copy this link:', registerLink) }
  }
  const newCount = (registrations || []).filter((r) => r.status === 'new').length

  return (
    <>
      <div className="content-header" style={{ marginBottom: 14 }}>
        <div>
          <h1>Students</h1>
          <p>{activeStudents.length} active{students.length > activeStudents.length ? ` · ${students.length - activeStudents.length} archived` : ''}</p>
        </div>
        {tab === 'registrations' && (
          <button className="btn btn-outline" onClick={copyRegisterLink}>{linkCopied ? 'Link copied ✓' : 'Copy registration link'}</button>
        )}
        {tab === 'students' && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-outline" onClick={() => exportStudentsCSV(sorted)}>Export CSV</button>
            <button className="btn btn-accent" onClick={() => setModal('add')}>+ Register student</button>
          </div>
        )}
      </div>

      <div className="tab-bar" role="tablist">
        {[{ key: 'students', label: 'Students' }, { key: 'registrations', label: 'Registrations', count: newCount }, { key: 'groups', label: 'Groups' }].map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} data-tour={`tab-${t.key}`} className={tab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>
            {t.label}{t.count > 0 && <span className="nav-count">{t.count}</span>}
          </button>
        ))}
      </div>

      {tab === 'groups' && <StudentGroups students={activeStudents} />}
      {tab === 'registrations' && <RegistrationsTab registrations={registrations} students={students} defaultRate={settings.defaultHourlyRate} />}
      {tab === 'students' && <>
      <div className="cal-toolbar">
        <div className="search-wrap" style={{ maxWidth: 420, flex: 1 }}>
          <span className="search-icon">🔍</span>
          <input placeholder="Search students…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)}>
          <option value="all">All grades</option>
          {gradeOptions.map((g) => <option key={g} value={g}>Grade {g}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Active or archived">
          <option value="active">Active students</option>
          <option value="archived">Archived</option>
          <option value="all">Active and archived</option>
        </select>
        <select value={regFilter} onChange={(e) => setRegFilter(e.target.value)} aria-label={`Registered for ${regYear}`}>
          <option value="all">Registered or not ({regYear})</option>
          <option value="registered">Registered for {regYear}</option>
          <option value="not">Not registered for {regYear}</option>
        </select>
        {notRegistered.length > 0 && (
          <button className="btn btn-outline btn-sm" onClick={() => setConfirmBulkArchive(true)}>Archive everyone not registered for {regYear}</button>
        )}
      </div>

      <div className="panel">
        <p className="muted" style={{ padding: '12px 14px 0' }}>Drag a column header to reorder it — your order is remembered next time you log in.</p>
        <div className="table-scroll">
          <table className="ledger">
            <thead>
              <tr>
                {columnOrder.map((key) => (
                  <th
                    key={key}
                    className={`sortable-th draggable-th ${dragKey === key ? 'dragging' : ''} ${overKey === key && dragKey !== key ? 'drag-over' : ''}`}
                    draggable
                    onDragStart={handleDragStart(key)}
                    onDragOver={handleDragOver(key)}
                    onDrop={handleDrop(key)}
                    onDragEnd={handleDragEnd}
                    onClick={() => toggleSort(key)}
                  >
                    {columnDefs[key].label}{sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((s, rowIndex) => (
                <tr key={s.id} className={s.archived ? 'row-archived' : ''}>
                  {columnOrder.map((key) => <td key={key}>{renderCell(key, s, regYear, setSummaryFor, rowIndex === 0)}</td>)}
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-outline btn-sm" data-tour={rowIndex === 0 ? 'student-edit' : undefined} onClick={() => setModal(s)}>Edit</button>{' '}
                    {/* Quotes are for students who pay in advance. */}
                    {!s.archived && isPrepaid(s) && <><button className="btn btn-outline btn-sm" onClick={() => navigate(`/admin/billing/quotes?new=${s.id}`)} title="Make a quote for this student">Quote</button>{' '}</>}
                    {(s.registrationIds || []).length > 0 && <><button className="btn btn-outline btn-sm" onClick={() => setDetailsFor(s)}>Registration</button>{' '}</>}
                    <button className="btn btn-outline btn-sm" onClick={() => setArchived(s, !s.archived)}>{s.archived ? 'Unarchive' : 'Archive'}</button>{' '}
                    <button className="btn btn-danger btn-sm" onClick={() => setConfirmDelete(s)}>Delete</button>
                  </td>
                </tr>
              ))}
              {sorted.length === 0 && (
                <tr><td colSpan={columnOrder.length + 1}><div className="empty-state">No students found.</div></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      </>}

      {modal && (
        <Modal title={modal === 'add' ? 'Register a student' : 'Edit student'} onClose={() => setModal(null)} width={560}>
          <StudentForm
            initial={modal === 'add' ? null : modal}
            defaultRate={settings.defaultHourlyRate}
            onSubmit={modal === 'add' ? handleAdd : handleEdit}
            onCancel={() => setModal(null)}
          />
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="Remove student?"
          onClose={() => setConfirmDelete(null)}
          footer={<>
            <button className="btn btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
            <button className="btn btn-danger" onClick={handleDelete}>Remove</button>
          </>}
        >
          <p>This removes {confirmDelete.firstName} {confirmDelete.lastName} from your student list. Their past sign-ins and invoices are kept.</p>
          <p className="muted">Not coming back this year? <strong>Archive</strong> instead: they disappear from the kiosk and lists but can be brought back any time.</p>
        </Modal>
      )}

      {confirmBulkArchive && (
        <Modal
          title={`Archive ${notRegistered.length} student${notRegistered.length === 1 ? '' : 's'}?`}
          onClose={() => setConfirmBulkArchive(false)}
          width={520}
          footer={<>
            <button className="btn btn-outline" onClick={() => setConfirmBulkArchive(false)}>Cancel</button>
            <button className="btn btn-danger" onClick={bulkArchive}>Archive {notRegistered.length}</button>
          </>}
        >
          <p>These active students aren’t registered for {regYear}. Archiving hides them from the kiosk, the student list and new bookings. Their invoices and attendance stay, and you can unarchive anyone later. Approving a registration for an archived student brings them back automatically.</p>
          <div className="picker-list" style={{ marginTop: 10 }}>
            {[...notRegistered].sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)).map((s) => (
              <div className="picker-row" key={s.id}>{s.firstName} {s.lastName}<span className="muted"> · {s.accountable?.contact}</span></div>
            ))}
          </div>
        </Modal>
      )}

      {summaryFor && (
        <StudentSummary
          student={students.find((x) => x.id === summaryFor.id) || summaryFor}
          onEdit={(st) => setModal(st)}
          onClose={() => setSummaryFor(null)}
        />
      )}

      {detailsFor && (
        <Modal title={`Registration details: ${detailsFor.firstName} ${detailsFor.lastName}`} onClose={() => setDetailsFor(null)} width={680}>
          {[...(detailsFor.registrationIds || [])].reverse().map((id) => {
            const r = regById.get(id)
            return r
              ? <div key={id} style={{ marginBottom: 20 }}><RegistrationDetails registration={r} /></div>
              : <p key={id} className="muted">A registration that has since been deleted.</p>
          })}
        </Modal>
      )}
    </>
  )
}

