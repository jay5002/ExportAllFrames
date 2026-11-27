type ArchiveCourse = { id: string; status: string; archivedAt?: string }
type Request = <T>(path: string, method?: string, body?: unknown, anonymous?: boolean) => Promise<T>

export async function persistCourseArchive<T extends ArchiveCourse>(request: Request, id: string, archived: boolean): Promise<T> {
  const health = await request<{ capabilities?: string[] }>('/health', 'GET', undefined, true)
  if (!health?.capabilities?.includes('course-archive-v1')) throw new Error('The connected SkillVerse server does not support safe archive and restore yet. Deploy the existing make-server-6593f319 function, then refresh this workspace. No archive request was sent.')
  const matches = (course: ArchiveCourse | undefined) => course?.id === id && course.status === 'Draft' &&
    (archived ? typeof course.archivedAt === 'string' && Number.isFinite(Date.parse(course.archivedAt)) : !course.archivedAt)
  const updated = await request<T>(`/courses/${encodeURIComponent(id)}`, 'PUT', { archived })
  if (!matches(updated)) throw new Error('The server did not confirm the requested archive state. Refresh your courses before trying again.')
  const workspace = await request<{ courses: T[] }>('/workspace')
  const saved = workspace?.courses?.find(course => course.id === id)
  if (!matches(saved)) throw new Error('The saved archive state could not be verified. Refresh your courses before trying again.')
  return saved!
}
