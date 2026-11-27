import { createContext, createElement, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { backend } from './backend'
import type { StudentNotification } from './types'
import { notificationAction } from './notificationActions'

function useStudentNotificationsState(enabled: boolean) {
  const [items, setItems] = useState<StudentNotification[]>([])
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState('')
  const [legacy, setLegacy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const reload = useCallback(async () => {
    if (!enabled) {
      setItems([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      setItems(await backend<StudentNotification[]>('/notifications'))
      setLegacy(false)
    } catch (failure) {
      if (failure instanceof Error && failure.message.includes('API endpoint not found')) {
        try {
          const [messages, workspace, assignments] = await Promise.all([
            backend<{ id: string; author: string; audience: string; body: string; createdAt: string; read: boolean }[]>('/messages'),
            backend<{ submissions: { id: string; assignment: string; course: string; status: string; score?: number; feedback?: string; submitted: string }[] }>('/workspace?view=learning'),
            backend<{ id: string; title: string; course: string; dueDate: string }[]>('/assignments'),
          ])
          setItems([
            ...messages.map(item => ({ id: item.id, type: 'announcement' as const, title: `Announcement from ${item.author}`, body: item.body, context: item.audience, occurredAt: item.createdAt, href: '/notifications', read: item.read })),
            ...assignments.map(item => ({ id: item.id, type: 'assignment' as const, title: `Assignment available: ${item.title}`, body: `${item.course} · Due ${item.dueDate}`, context: item.course, occurredAt: item.dueDate, href: '/assignments', read: true })),
            ...workspace.submissions.filter(item => item.status === 'Graded').map(item => ({ id: item.id, type: 'grade' as const, title: `${item.assignment} graded`, body: `${item.score}/100${item.feedback ? ` · ${item.feedback}` : ''}`, context: item.course, occurredAt: item.submitted, href: '/assignments', read: true })),
          ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)))
          setLegacy(true)
        } catch (fallbackFailure) {
          setError(fallbackFailure instanceof Error ? fallbackFailure.message : 'Unable to load notifications')
        }
      } else {
        setError(failure instanceof Error ? failure.message : 'Unable to load notifications')
      }
    } finally {
      setLoading(false)
    }
  }, [enabled])
  useEffect(() => { void reload() }, [reload])
  const markRead = async (item: StudentNotification) => {
    if (busy || loading) return
    setBusy(true); setError(''); setNotice('')
    try {
      const updated = legacy && item.type === 'announcement'
        ? { ...item, ...(await backend<{ read: boolean }>(`/messages/${encodeURIComponent(item.id)}`, 'PUT', {})) }
        : await backend<StudentNotification>(`/notifications/${item.type}/${encodeURIComponent(item.id)}`, 'PUT', {})
      if (updated?.read !== true || updated.id !== item.id || updated.type !== item.type) throw new Error('The server did not confirm the read status. Please refresh and try again.')
      setItems(current => current.map(record => record.type === updated.type && record.id === updated.id ? updated : record))
      setNotice('Notification marked as read.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to mark notification as read')
    } finally { setBusy(false) }
  }
  const manage = async (action: 'read' | 'clear' | 'dismiss', item?: StudentNotification) => {
    if (busy || loading) return
    setBusy(true); setError(''); setNotice('')
    try {
      if (legacy) throw new Error('Notification management requires the current notification API. Refresh after updating the existing SkillVerse Edge Function.')
      const result = await notificationAction(backend, action, item ? [item] : items)
      const affected = new Set(result.map(record => `${record.type}:${record.id}`))
      setItems(current => action !== 'read' ? current.filter(record => !affected.has(`${record.type}:${record.id}`)) : current.map(record => affected.has(`${record.type}:${record.id}`) ? { ...record, read: true } : record))
      setNotice(action === 'read' ? 'Notifications marked as read.' : action === 'dismiss' ? 'Notification deleted.' : 'Notifications cleared.')
    } catch (failure) {
      await reload()
      setError(failure instanceof Error ? failure.message : 'Unable to manage notifications')
    } finally { setBusy(false) }
  }
  return { items, unread: items.filter(item => !item.read).length, loading, error, legacy, reload, markRead, busy, manage, notice }
}

type NotificationState = ReturnType<typeof useStudentNotificationsState>
const NotificationContext = createContext<NotificationState | null>(null)

export function StudentNotificationsProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const value = useStudentNotificationsState(enabled)
  return createElement(NotificationContext.Provider, { value }, children)
}

export default function useStudentNotifications() {
  const context = useContext(NotificationContext)
  if (!context) throw new Error('StudentNotificationsProvider is required')
  return context
}
