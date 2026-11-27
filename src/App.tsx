import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/dashboard/Layout'
import AuthProvider, { ProtectedRoute, StudentRoute, useAuth } from './components/auth/AuthProvider'
import AuthPage from './components/auth/AuthPage'

const DashboardHome = lazy(() => import('./components/dashboard/DashboardHome'))
const MyCourses = lazy(() => import('./components/dashboard/MyCourses'))
const VideoLessons = lazy(() => import('./components/dashboard/VideoLessons'))
const Assignments = lazy(() => import('./components/dashboard/Assignments'))
const Quizzes = lazy(() => import('./components/dashboard/Quizzes'))
const Progress = lazy(() => import('./components/dashboard/Progress'))
const Notifications = lazy(() => import('./components/dashboard/Notifications'))
const InstructorDashboard = lazy(() => import('./components/dashboard/InstructorDashboard'))
const InstructorAssessments = lazy(() => import('./components/dashboard/InstructorAssessments'))
const ProfileSettings = lazy(() => import('./components/dashboard/ProfileSettings'))

// Send each role to its own workspace for the root URL and unknown paths.
function RoleHome() {
  const { profile } = useAuth()
  return <Navigate to={profile?.role === 'instructor' ? '/instructor' : '/dashboard'} replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
      <Suspense fallback={<div className="auth-page"><p role="status">Opening SkillVerse…</p></div>}><Routes>
        <Route path="/login" element={<AuthPage key="login" />} />
        <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
        <Route path="/forgot-password" element={<AuthPage key="forgot" mode="forgot" />} />
        <Route path="/reset-password" element={<AuthPage key="reset" mode="reset" />} />
        <Route element={<ProtectedRoute />}>
        <Route path="/" element={<Layout />}>
          <Route index element={<RoleHome />} />
          <Route element={<StudentRoute />}>
          <Route path="dashboard"     element={<DashboardHome />} />
          <Route path="courses"       element={<MyCourses />} />
          <Route path="video-lessons" element={<VideoLessons />} />
          <Route path="assignments"   element={<Assignments />} />
          <Route path="quizzes"       element={<Quizzes />} />
          <Route path="progress"      element={<Progress />} />
          <Route path="analytics"     element={<Navigate to="/progress" replace />} />
          <Route path="notifications" element={<Notifications />} />
          </Route>
          <Route path="profile" element={<ProfileSettings />} />
          <Route element={<ProtectedRoute instructor />}>
          <Route path="instructor" element={<InstructorDashboard />} />
          <Route path="instructor/courses" element={<InstructorDashboard view="courses" />} />
          <Route path="instructor/students" element={<InstructorDashboard view="students" />} />
          <Route path="instructor/assignments" element={<InstructorAssessments kind="assignments" />} />
          <Route path="instructor/quizzes" element={<InstructorAssessments kind="quizzes" />} />
          <Route path="instructor/grading" element={<InstructorDashboard view="grading" />} />
          </Route>
          <Route path="*"             element={<RoleHome />} />
        </Route>
        </Route>
      </Routes></Suspense>
      </AuthProvider>
    </BrowserRouter>
  )
}
