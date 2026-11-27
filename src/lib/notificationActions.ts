type NotificationRef = { type: string; id: string; read?: boolean }
type Request = <T>(path: string, method?: string, body?: unknown, anonymous?: boolean) => Promise<T>
type Action = 'read' | 'clear' | 'dismiss'

const key = (item: NotificationRef) => `${item.type}:${item.id}`
const deploymentMessage = 'Notification deletion is not enabled on the connected server yet. Deploy the existing make-server-6593f319 Edge Function with notification-management-v1, then refresh. No notifications were deleted.'

/** Only return records whose mutation was explicitly acknowledged by the server. */
export async function notificationAction(request: Request, action: Action, items: NotificationRef[]) {
  const health = await request<{ capabilities?: string[] }>('/health', 'GET', undefined, true)
  const supported = health?.capabilities?.includes('notification-management-v1') === true
  if (action !== 'read' && !supported) throw new Error(deploymentMessage)
  if (action === 'dismiss') {
    const item = items[0]
    if (!item) throw new Error('Choose a notification to delete.')
    const result = await request<NotificationRef & { dismissed?: boolean }>(`/notifications/${item.type}/${encodeURIComponent(item.id)}`, 'PUT', { action: 'dismiss' })
    if (!result || result.dismissed !== true || key(result) !== key(item)) throw new Error('The server did not confirm notification deletion. Refresh to check its saved status.')
    return [item]
  }
  if (action === 'read' && !supported) {
    // API 2.1 supports individual persisted reads, but not bulk management.
    const affected: NotificationRef[] = []
    for (const item of items.filter(item => !item.read)) {
      const result = await request<NotificationRef>(`/notifications/${item.type}/${encodeURIComponent(item.id)}`, 'PUT', {})
      if (!result || result.read !== true || key(result) !== key(item)) throw new Error('The server did not confirm all read updates. Refresh to check saved read status.')
      affected.push(item)
    }
    return affected
  }
  const result = await request<{ action?: string; affected?: NotificationRef[] }>('/notifications/manage', 'PUT', { action })
  if (!result || result.action !== action || !Array.isArray(result.affected) || result.affected.some(item => !item || typeof item.id !== 'string' || !['announcement', 'assignment', 'grade'].includes(item.type))) {
    throw new Error('The server did not confirm this notification operation. Refresh to check saved status.')
  }
  return result.affected
}
