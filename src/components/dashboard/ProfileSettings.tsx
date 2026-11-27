import { useState, type FormEvent } from 'react'
import { backend } from '../../lib/backend'
import { supabase } from '../../lib/supabase'
import type { Profile } from '../../lib/types'
import { useAuth } from '../auth/AuthProvider'

export default function ProfileSettings() {
  const { profile, session, refresh } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim()
    setBusy(true); setError(''); setNotice('')
    try {
      await backend<Profile>('/auth/me', 'PUT', { name })
      await refresh()
      setNotice('Account name updated across your SkillVerse workspace.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update your account')
    } finally { setBusy(false) }
  }

  async function sendPasswordReset() {
    const email = session?.user.email
    if (!email || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const { error: failure } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` })
      if (failure) throw failure
      setNotice('Password reset instructions were sent to your account email.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to send password reset instructions')
    } finally { setBusy(false) }
  }

  return <main className="sv-page">
    <div className="sv-page-header"><div><p className="sv-eyebrow">Account</p><h1 className="sv-title">Account settings</h1><p className="sv-subtitle">Manage your identity and sign-in security without changing your assigned role.</p></div></div>
    {error && <p className="sv-alert sv-alert-error" role="alert">{error}</p>}
    {notice && <p className="sv-alert sv-alert-success" role="status">{notice}</p>}
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="sv-card sv-card-pad">
        <h2 className="sv-section-title">Profile</h2>
        <form className="mt-5 space-y-4" onSubmit={event => void saveName(event)}>
          <label className="sv-label">Display name<input className="sv-field mt-1" name="name" defaultValue={profile?.name} maxLength={100} required /></label>
          <label className="sv-label">Email address<input className="sv-field mt-1 bg-slate-50" value={session?.user.email ?? ''} readOnly /></label>
          <label className="sv-label">Workspace role<input className="sv-field mt-1 bg-slate-50 capitalize" value={profile?.role ?? ''} readOnly /></label>
          <p className="sv-meta">Roles are server-managed and cannot be changed from account settings.</p>
          <button className="sv-button" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
        </form>
      </section>
      <section className="sv-card sv-card-pad">
        <h2 className="sv-section-title">Password</h2>
        <p className="sv-desc mt-3">Send a secure Supabase password-reset link to your account email. The link opens the existing SkillVerse reset flow.</p>
        <button className="sv-btn-secondary mt-5" type="button" disabled={busy || !session?.user.email} onClick={() => void sendPasswordReset()}>{busy ? 'Please wait…' : 'Send password reset email'}</button>
      </section>
    </div>
  </main>
}
