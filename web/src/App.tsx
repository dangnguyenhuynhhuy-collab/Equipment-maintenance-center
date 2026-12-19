import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { useAuth } from './lib/auth'
import { Layout } from './components/Layout'
import { Login } from './pages/Login'
import { ForceChangePassword } from './pages/ForceChangePassword'
import { Dashboard } from './pages/Dashboard'
import { OilMaster } from './pages/OilMaster'
import { Equipment } from './pages/Equipment'
import { TestPlan } from './pages/TestPlan'
import { Samples } from './pages/Samples'
import { Results } from './pages/Results'
import { Analysis } from './pages/Analysis'
import { Abnormality } from './pages/Abnormality'
import { Trend } from './pages/Trend'
import { Vibration } from './pages/Vibration'
import { Condition } from './pages/Condition'
import { Thermal } from './pages/Thermal'
import { Admin } from './pages/Admin'
import { Reports } from './pages/Reports'
import { ProcessThermal } from './pages/ProcessThermal'
import { Breakdowns } from './pages/Breakdowns'
import { OilImport } from './pages/OilImport'
import { OilPlan } from './pages/OilPlan'
import { ThermalLog } from './pages/ThermalLog'
import { MaintenanceReport } from './pages/MaintenanceReport'
import { MODULES } from './config/modules'
import { useI18n } from './i18n'
import { ToastProvider } from './components/Toast'

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-navy-950 text-sm text-slate-300">
        ...
      </div>
    )
  }
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace />
  if (user.mustChangePassword) return <ForceChangePassword />
  return <>{children}</>
}

function PermissionRoute({ path, children }: { path: string; children: ReactNode }) {
  const { can } = useAuth()
  const { t } = useI18n()
  const module = MODULES.find((item) => item.path === path)
  if (module && !can(module.permission)) {
    return (
      <div className="card p-10 text-center">
        <p className="text-sm font-semibold text-navy-900">403</p>
        <p className="mt-1 text-sm text-slate-500">{t('admin.forbidden')}</p>
      </div>
    )
  }
  return <>{children}</>
}

export default function App() {
  return (
    <ToastProvider>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/oil-master" element={<PermissionRoute path="/oil-master"><OilMaster /></PermissionRoute>} />
        <Route path="/equipment" element={<PermissionRoute path="/equipment"><Equipment /></PermissionRoute>} />
        <Route path="/admin" element={<PermissionRoute path="/admin"><Admin /></PermissionRoute>} />
        <Route path="/test-plan" element={<PermissionRoute path="/test-plan"><TestPlan /></PermissionRoute>} />
        <Route path="/samples" element={<PermissionRoute path="/samples"><Samples /></PermissionRoute>} />
        <Route path="/results" element={<PermissionRoute path="/results"><Results /></PermissionRoute>} />
        <Route path="/analysis" element={<PermissionRoute path="/analysis"><Analysis /></PermissionRoute>} />
        <Route path="/abnormality" element={<PermissionRoute path="/abnormality"><Abnormality /></PermissionRoute>} />
        <Route path="/trend" element={<PermissionRoute path="/trend"><Trend /></PermissionRoute>} />
        <Route path="/vibration" element={<PermissionRoute path="/vibration"><Vibration /></PermissionRoute>} />
        <Route path="/thermal" element={<PermissionRoute path="/thermal"><Thermal /></PermissionRoute>} />
        <Route path="/condition" element={<PermissionRoute path="/condition"><Condition /></PermissionRoute>} />
        <Route path="/reports" element={<PermissionRoute path="/reports"><Reports /></PermissionRoute>} />
        <Route path="/process-thermal" element={<PermissionRoute path="/process-thermal"><ProcessThermal /></PermissionRoute>} />
        <Route path="/breakdowns" element={<PermissionRoute path="/breakdowns"><Breakdowns /></PermissionRoute>} />
        <Route path="/oil-import" element={<PermissionRoute path="/oil-import"><OilImport /></PermissionRoute>} />
        <Route path="/thermal-log" element={<PermissionRoute path="/thermal-log"><ThermalLog /></PermissionRoute>} />
        <Route path="/oil-plan" element={<PermissionRoute path="/oil-plan"><OilPlan /></PermissionRoute>} />
        <Route path="/maintenance-report" element={<PermissionRoute path="/maintenance-report"><MaintenanceReport /></PermissionRoute>} />
      </Route>
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
    </ToastProvider>
  )
}
