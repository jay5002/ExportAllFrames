import { Link } from 'react-router-dom'
import useStudentNotifications from '../../lib/useStudentNotifications'

export default function WorkspaceRecords() {
  const { items, unread, loading, error, legacy, reload, markRead, busy, manage, notice } = useStudentNotifications()
  return <section className="sv-card sv-card-pad" aria-busy={loading || busy}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><div className="flex flex-wrap items-center gap-2"><h2 className="sv-section-title">Your notifications</h2>{unread > 0 && <span className="sv-badge">{unread} unread</span>}</div>
        <p className="sv-meta mt-1">Instructor announcements, assignment updates, and published grades for your enrolled courses.</p></div>
      <div className="flex flex-wrap gap-2">
        <button disabled={loading || busy || !unread} onClick={() => void manage('read')} className="sv-btn-secondary min-h-11">Mark all as read</button>
        <button disabled={loading || busy || !items.length} onClick={() => { if (window.confirm('Clear all your current notifications? They will stay removed after refresh. Course records, messages, submissions, and grades are preserved.')) void manage('clear') }} className="sv-btn-secondary min-h-11">Clear all notifications</button>
        <button disabled={loading || busy} onClick={() => void reload()} className="sv-btn-secondary min-h-11">Refresh</button>
      </div>
    </div>
    {loading && <p role="status" className="sv-state mt-4">Loading notifications…</p>}
    {busy && <p role="status" className="sv-state mt-4">Saving notification changes…</p>}
    {notice && !error && <p role="status" className="sv-alert sv-alert-success mt-4">{notice}</p>}
    {error && <div role="alert" className="sv-alert sv-alert-error mt-4">{error}<button disabled={busy || loading} className="sv-link ml-2" onClick={() => void reload()}>Refresh notifications</button></div>}
    {legacy && <p className="sv-meta mt-4">Announcements use saved read status. Assignment and grade read status requires the latest notification API deployment.</p>}
    {!loading && <div className="mt-4">
      {items.length === 0 && <p className="sv-empty">No notifications yet. Updates from your instructors will appear here.</p>}
      {items.map(item => <article key={`${item.type}:${item.id}`} className="border-t border-slate-100 py-4 first:border-t-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>{!item.read && <span className="sv-badge">New</span>}</div>
            <p className="sv-meta mt-1">{item.context} · {new Date(item.occurredAt).toLocaleString()}</p></div>
          <span className={`sv-badge ${item.type === 'grade' ? 'sv-badge-success' : item.type === 'assignment' ? 'sv-badge-warn' : ''}`}>{item.type === 'grade' ? 'Grade' : item.type === 'assignment' ? 'Assignment' : 'Announcement'}</span>
        </div>
        <p className="sv-desc mt-3 max-w-[75ch] whitespace-pre-wrap break-words">{item.body}</p>
        <div className="mt-2 flex flex-wrap gap-2"><Link className="sv-link -ml-2" to={item.href}>{item.type === 'announcement' ? 'View details' : 'Open assignment'}</Link>
          <button disabled={busy || item.read} className="sv-link disabled:text-slate-500" onClick={() => void markRead(item)}>{item.read ? 'Read' : 'Mark as read'}</button>
          <button disabled={busy} className="sv-btn-ghost min-h-11 min-w-11" aria-label={`Delete notification: ${item.title}`} onClick={() => void manage('dismiss', item)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" /></svg></button></div>
      </article>)}
    </div>}
  </section>
}
