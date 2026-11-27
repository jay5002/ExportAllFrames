# SkillVerse LMS production-readiness implementation plan

## Objective

Stabilize the existing React/Vite + Supabase SkillVerse LMS without redesigning it, replacing its storage model, applying SQL, seeding/resetting data, or deploying/publishing automatically. Preserve the current light-blue/white interface and the single existing `skillverse:v2:` record namespace in `kv_store_6593f319`.

The work will use the existing Supabase Auth client, `X-Access-Token` frontend contract, `make-server-6593f319` Edge Function, and current KV records. The Admin Panel will not be reintroduced.

## Audit baseline and confirmed findings

### Existing architecture

- Supabase Auth owns registration, confirmation, login, session refresh/persistence, recovery, password updates, and logout.
- `supabase/functions/server/main.ts` creates a service-role Supabase client, authenticates each `X-Access-Token` with `auth.getUser`, and serves `createApp`.
- Server-owned profiles support only `student` and `instructor`; editable Auth metadata cannot promote a user.
- LMS data uses one existing `skillverse:v2:` namespace in `kv_store_6593f319`.
- Courses, enrollments, lessons, assignments, quizzes, submissions, attempts, announcements, read state, and notification read state are persistent server records.
- The current source has no Admin routes or workspace.
- The “Load sample courses” button is absent, but an unused frontend handler remains. The existing idempotent backend seed route and existing course records will remain untouched.

### Baseline checks already run

- `pnpm backend:check`: passed.
- `pnpm backend:deployment-test`: 5/5 passed.
- `pnpm exec tsc --noEmit`: passed.
- `pnpm build`: passed; emitted a large initial JavaScript chunk warning (~1.24 MB before gzip).
- `pnpm dlx deno test --no-config --node-modules-dir=auto supabase/functions/server/app.test.ts`: 20/20 passed.
- `pnpm dlx deno check --no-config --node-modules-dir=auto supabase/functions/server/main.ts`: passed.
- `pnpm backend:verify-live`: passed the unauthenticated routing/auth/CORS baseline.
- Live `/health` currently returns API `2.1.0` with `assessment-management-v1` and `student-notifications-v1`. Therefore, the previous note that those capabilities were not deployed is stale. Signed-in live workflows are still unverified.

### Confirmed defects and gaps

1. **Backend role separation is incomplete**
   - The frontend keeps instructors in instructor routes, but `GET /workspace?view=learning` lets an instructor request the student catalogue.
   - Enrollment, assignment-submission, and quiz-attempt mutations do not all explicitly require a student profile.
   - Root cause: authorization is enforced primarily through ownership/enrollment checks, while some student-only role checks are missing.

2. **Course renames produce stale cross-panel data**
   - Assignments, quizzes, submissions, enrollments, and courses contain denormalized names.
   - Updating a course title or profile name does not update those historical snapshots, so student and instructor pages can disagree.
   - Root cause: response endpoints return stored snapshot fields rather than resolving current course/profile names.

3. **Course deletion is absent**
   - There is no safe instructor action or backend contract.
   - Chosen behavior: reversible soft archive. Archiving unpublishes and hides the course from students while preserving lessons, enrollments, submissions, attempts, grades, and announcements; restoring returns it as a draft.

4. **Account settings are absent**
   - `PUT /auth/me` exists, but there is no settings route or UI.
   - Profile navigation currently maps to the dashboard, and instructors are redirected away from any non-instructor route.

5. **Mobile shell consumes excessive width**
   - At phone widths the sidebar remains a fixed 72px column, leaving only 248px at 320px viewport width.
   - Root cause: “collapsed” desktop navigation is also used as mobile navigation; there is no off-canvas menu.

6. **Notification/message duplication and timestamp quality need hardening**
   - Announcement creation has no idempotency key, so a retry after an uncertain response can create a duplicate.
   - Legacy/sample assignments without `publishedAt` or `createdAt` use the due date as the notification event time, which can place future-dated notifications at the top.
   - The current frontend does correctly reject a send response without a positive `recipientCount`, and recipient snapshots/read isolation already have backend tests.

7. **Redundant frontend requests exist**
   - Layout, dashboard, and notification page can each instantiate the notification hook, causing duplicate `/notifications` requests.
   - Marking one notification read dispatches an event that immediately reloads the same feed.
   - Header course search fetches workspace data on every route mount even when search is never used.

8. **Instructor empty state is generic**
   - A new instructor gets the header Create Course action, but the course list itself says “No matching results found” rather than giving a purpose-built empty state.

9. **Performance warning**
   - All major pages and chart code are eagerly bundled, producing Vite’s large-chunk warning.

10. **Database hardening remains unresolved and will not be changed**
    - The pending migration affects the shared KV table and still requires explicit approval.
    - A minimal anonymous HEAD/count probe returned HTTP 200 with zero visible rows. This is inconclusive: it may mean RLS hides rows or the visible result is empty, but it does not prove grants/policies are safe.
    - No SQL, policy, grant, migration, or record mutation will be run as part of this work.

## Implementation

### 1. Strengthen server-side authorization and workspace selection

In `supabase/functions/server/app.ts`:

- Add a `student(c)` guard parallel to `instructor(c)`.
- Make instructor workspace selection profile-driven; ignore attempts to switch an instructor into `view=learning`.
- Require student role for:
  - enrollment listing and enrollment/progress mutations;
  - assignment submissions;
  - quiz start, answer-save, and submission/finalization.
- Keep instructor assessment list/report endpoints and owned authoring endpoints unchanged.
- Continue verifying course ownership on every instructor mutation.
- Preserve default-student behavior for authenticated legacy users with no profile record, without trusting Auth role metadata.

This closes API-level role bypasses while retaining the existing frontend routing behavior.

### 2. Add reversible course archive/restore

Use fields in the existing course JSON record; do not add a table or migration:

- `archivedAt?: string`
- `archivedBy?: string` if useful for audit trace

Extend the existing owner-only course update contract:

- `{ archived: true }` sets the course to `Draft` and records `archivedAt`.
- `{ archived: false }` clears archive state but leaves the course `Draft`; restoring never republishes automatically.
- Publishing an archived course is rejected until it is restored.

Visibility and safety:

- Student catalogue, lesson access, enrollment, assignments, quizzes, and student notifications treat archived courses as unavailable.
- Existing enrollment/progress/submission/attempt/grade records remain untouched.
- Instructor workspace still returns archived courses so they can be restored and historical student/grade records remain available.
- Archived courses cannot receive new curriculum or assessment mutations until restored.
- The instructor UI shows an Archived badge and Restore action.
- Archive requires explicit browser confirmation explaining that the course will disappear from students but records will be preserved.
- A published course is automatically unpublished as part of archive, matching the selected behavior.

No `DELETE`, KV deletion, cascade, or destructive database operation will be introduced.

### 3. Resolve current names at read time

Add small response-enrichment helpers in the Edge Function:

- Build maps of current courses and profiles only within endpoints that already load those record groups.
- Return the current course name for assignments, quizzes, submissions, notifications, and instructor student rows.
- Return the current instructor profile name in the student catalogue where available.
- Return the current student profile name/initials in instructor directories and reports where available.
- Preserve immutable historical message author/audience snapshots for already-sent announcements; those describe what was delivered at send time.
- Do not bulk rewrite or backfill records.

This fixes panel synchronization without risky multi-record writes or migrations.

### 4. Make announcement creation idempotent and delivery feedback exact

Frontend:

- Generate one `crypto.randomUUID()` client request ID per send action.
- Submit it with the existing audience/body payload.
- Keep the send button disabled while pending.
- Show the confirmed number of recipients in the success notice.

Backend:

- Validate an optional client request ID.
- For requests with an ID, use a deterministic instructor-scoped message record ID and `store.insert`.
- If the same instructor retries the same ID, return the already-saved message instead of creating another.
- Never let one instructor collide with another instructor’s request IDs.
- Continue snapshotting eligible enrolled student IDs, excluding instructors.
- Continue rejecting zero-recipient sends and non-owned course audiences.

Add concurrency/idempotency tests for the same request ID and retain existing recipient/read-isolation tests.

### 5. Improve notification derivation and sharing

Backend:

- Keep one unified private feed from existing announcement, assignment, and graded-submission records.
- For legacy assignments without publish/create timestamps, use the owning course’s creation timestamp before falling back to the due date.
- Exclude archived/draft courses and draft assessments.
- Keep per-student read keys and ownership checks unchanged.

Frontend:

- Introduce a student notification provider in the existing hook module so Layout, Dashboard, and Notifications consume one request/state instance.
- Mark-read updates shared local state without immediately re-fetching the same feed.
- Preserve explicit Refresh and retry.
- Keep old-server compatibility behavior, but API 2.1.0+ remains the normal path.

### 6. Add account settings without role mutation

Create `src/components/dashboard/ProfileSettings.tsx` and a protected `/profile` route available to both roles:

- Show current name, email (read-only), and server-owned role.
- Save display name through existing `PUT /auth/me`, then call AuthProvider refresh so header/sidebar update.
- Provide a password-reset action using Supabase Auth and the existing `/reset-password` callback.
- Do not allow email or role editing.
- Keep logout and account switching behavior.

Navigation:

- Add Profile/Settings to both student and instructor navigation and the account dropdown.
- Update role-aware navigation so instructors may open `/profile` but still cannot enter student learning routes.

### 7. Improve instructor course states and remove dead sample UI code

In `InstructorDashboard.tsx`:

- Remove the unused `loadSamples` handler and all frontend references to `/seed/sample-courses`.
- Preserve the backend route and existing sample records.
- Replace the generic zero-course result with a clean new-instructor state and working Create Course button.
- Distinguish “no courses yet” from “no courses match this search.”
- Add archive/restore controls and clear status feedback.
- Keep create/edit/publish/unpublish/curriculum behavior and current visual styling.
- After course rename/archive/restore, reload the authoritative workspace where needed instead of relying on stale local denormalized data.

### 8. Fix phone navigation while preserving tablet/desktop

Refine `Layout.tsx`, `Header.tsx`, `Sidebar.tsx`, and `src/index.css`:

- Below the phone breakpoint, remove the sidebar from document flow.
- Add an accessible header menu button.
- Open the existing full-width sidebar as an off-canvas panel with backdrop.
- Close it on route selection, backdrop click, and Escape.
- Keep the current collapsible 72/240px behavior for tablet/desktop.
- Keep header search and account menu usable at 320px.
- Preserve page padding, card grids, lesson stacking, dialog bounds, table card fallback, and desktop layout.
- Add safe overflow and touch-target rules; no visual redesign.

Target static/manual viewport checks: 320, 375, 390, 430, 768, 1024, 1366, and 1440px.

### 9. Reduce initial bundle and unnecessary fetching

- Convert major route pages to `React.lazy` imports with one accessible loading fallback.
- Keep AuthProvider/AuthPage eager so authentication renders immediately.
- Lazy-load charts with their containing dashboard routes naturally.
- Fetch Header search courses on first focus (and cache per role for the current mounted shell) rather than on every mount.
- Do not add a state-management or data-fetching dependency.

Confirm whether the initial bundle warning is eliminated or materially reduced; report any remaining chart chunk warning rather than hiding Vite thresholds.

### 10. Versioning and documentation

- Bump the source API health version to `2.2.0` because archive/idempotency/role-hardening contracts require a new Edge Function deployment.
- Advertise a `course-archive-v1` capability if the frontend needs to disable archive safely against an older server.
- Update deployment verification expectations to `2.2.0`.
- Update `LMS_BACKEND.md`:
  - record that live baseline was API 2.1.0 at audit time;
  - describe the new source-only 2.2.0 changes;
  - state that Edge Function deployment and frontend republication are required after implementation;
  - retain the prohibition on automatic SQL/deployment;
  - retain the pending migration warning and owner-run acceptance checklist.

## Tests to add or extend

Extend `supabase/functions/server/app.test.ts` for:

1. Instructor query parameters cannot switch to a student workspace.
2. Instructor/forged-role accounts cannot enroll, submit assignments, or start/save/submit quizzes.
3. Archive is owner-only, unpublishes immediately, blocks student access/new enrollment, and preserves enrollment/progress/submission/attempt records.
4. Restore returns the course as Draft and does not republish.
5. Current course/profile names are returned consistently after edits without rewriting historical records.
6. Archived courses do not generate assignment notifications.
7. Duplicate announcement request IDs create one message and return the same recipient snapshot.
8. Different instructors cannot collide on idempotency IDs.
9. Existing announcement, grade, answer-key, course-ownership, and per-student read-isolation tests remain green.

Extend deployment tests for:

- API 2.2.0 health expectation.
- Required capability advertisement if introduced.
- Existing safe deployment command and no-SQL guard remain unchanged.

## Verification after implementation

Run exactly:

```sh
pnpm backend:check
pnpm backend:deployment-test
pnpm exec tsc --noEmit
pnpm build
pnpm dlx deno test --no-config --node-modules-dir=auto supabase/functions/server/app.test.ts
pnpm dlx deno check --no-config --node-modules-dir=auto supabase/functions/server/main.ts
```

Also:

- Inspect production bundle output/chunk sizes.
- Exercise unauthenticated local route/auth guards where possible.
- Perform browser checks against the already-running preview at all requested widths, without starting another dev server.
- Run `pnpm backend:verify-live` only as a read-only comparison. It is expected to fail the new 2.2.0 version check until the user separately authorizes deployment; that expected failure must be reported as “source newer than live,” not as a local implementation failure.

## Owner-run signed-in live acceptance

No credentials will be requested in chat. After the user separately deploys/re-publishes, provide a concise checklist using one instructor and two dedicated students:

1. Register/confirm/login each role; refresh; logout; recover password.
2. Confirm each account always opens only its authorized workspace.
3. Create, fill, publish, edit, rename, unpublish, archive, and restore a course.
4. Confirm student catalogue visibility changes and current naming.
5. Enroll both students; save progress; refresh and cross-device check.
6. Create/publish assignments/quizzes; submit/attempt; grade with feedback.
7. Send all-student and course-specific announcements; confirm exact recipients, no duplicates, timestamps, persistence, and isolated read state.
8. Confirm Student B never sees Student A’s submission, grade, feedback, progress, or notification state.
9. Confirm another instructor cannot edit/archive/grade the first instructor’s records.
10. Check 320–1440px viewports and keyboard/mobile menus.

These workflows will not be claimed as passed until the owner executes them against real accounts.

## Files expected to change

- `src/App.tsx`
- `src/components/auth/AuthProvider.tsx` only if needed for clean profile refresh behavior
- `src/components/dashboard/Header.tsx`
- `src/components/dashboard/InstructorDashboard.tsx`
- `src/components/dashboard/Layout.tsx`
- `src/components/dashboard/Sidebar.tsx`
- `src/components/dashboard/ProfileSettings.tsx` (new)
- `src/index.css`
- `src/lib/types.ts`
- `src/lib/useStudentNotifications.ts`
- `supabase/functions/server/app.ts`
- `supabase/functions/server/app.test.ts`
- `scripts/lms-deployment.mjs`
- `scripts/lms-deployment.test.mjs` if capability/version assertions are added
- `LMS_BACKEND.md`

Other files will be changed only if implementation evidence requires a narrowly scoped adjustment.

## Explicit non-actions

- Do not deploy the Edge Function.
- Do not publish the frontend.
- Do not apply or modify the pending SQL migration.
- Do not change RLS/grants/policies.
- Do not inspect, reset, reseed, backfill, delete, or expose production records.
- Do not add a second storage system, table, API service, notification model, or Admin Panel.
- Do not hard-delete courses or related learner records.
- Do not expose service keys or deployment credentials.

## Final report requirements

The implementation turn will report:

1. Problems confirmed and root causes.
2. Files modified.
3. Backend changes.
4. Frontend changes.
5. Database changes (expected: none).
6. Checks passed and failed.
7. Signed-in tests not run and owner checklist.
8. Edge Function deployment requirement.
9. Frontend republication requirement.
10. Remaining risks: pending migration/security review, no signed-in production evidence, email/SMTP configuration, Make prototype privacy/scalability limitations, and any remaining bundle or browser-verification limitation.
