import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import type { MetaResponse } from '../lib/types'
import { useI18n } from '../i18n'
import { formatDate } from '../lib/format'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'

type AdminUser = {
  id: number
  username: string
  fullName: string
  email: string | null
  language: string
  isActive: boolean
  isDemo: boolean
  mustChangePassword: boolean
  lastLoginAt: string | null
  createdAt: string
  roleCode: string
  roleNameVi: string
  roleNameZh: string
  departmentId: number | null
  departmentNameVi: string | null
  departmentNameZh: string | null
}

type Department = MetaResponse['filters']['departments'][number]

type AdminRole = {
  id: number
  code: string
  nameVi: string
  nameZh: string
  description: string
  permissionCount: number
  permissions: string[]
}

type AuditLog = {
  id: number
  entityType: string | null
  entityId: string | null
  action: string
  fieldName: string | null
  oldValue: string | null
  newValue: string | null
  userName: string | null
  ipAddress: string | null
  createdAt: string
}

type Setting = {
  key: string
  value: unknown
  description: string | null
  updatedAt: string
}

type UserForm = {
  username: string
  fullName: string
  email: string
  roleCode: string
  language: 'vi' | 'zh'
  isActive: boolean
  departmentId: string
  password: string
}

const EMPTY_FORM: UserForm = {
  username: '',
  fullName: '',
  email: '',
  roleCode: 'VIEWER',
  language: 'vi',
  isActive: true,
  departmentId: '',
  password: ''
}

/** Create / edit account and reset password dialogs / 账号管理对话框. */
function UserDialogs({
  roles,
  departments,
  editing,
  resetting,
  creating,
  onClose,
  onSaved
}: {
  roles: AdminRole[]
  departments: Department[]
  editing: AdminUser | null
  resetting: AdminUser | null
  creating: boolean
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const { t, language } = useI18n()
  const [form, setForm] = useState<UserForm>(EMPTY_FORM)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setError(null)
    if (editing) {
      setForm({
        ...EMPTY_FORM,
        username: editing.username,
        fullName: editing.fullName,
        email: editing.email ?? '',
        roleCode: editing.roleCode,
        isActive: editing.isActive,
        departmentId: editing.departmentId ? String(editing.departmentId) : ''
      })
    } else {
      setForm(EMPTY_FORM)
    }
  }, [editing, resetting, creating])

  const set = <K extends keyof UserForm>(key: K, value: UserForm[K]) => setForm((f) => ({ ...f, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setSaving(true)
    try {
      if (creating) {
        await api('/admin/users', {
          method: 'POST',
          body: {
            username: form.username.trim(),
            fullName: form.fullName.trim(),
            email: form.email.trim() || null,
            roleCode: form.roleCode,
            language: form.language,
            departmentId: form.departmentId ? Number(form.departmentId) : null,
            password: form.password
          }
        })
        onSaved(t('admin.userSaved'))
      } else if (editing) {
        await api('/admin/users/' + editing.id, {
          method: 'PATCH',
          body: {
            fullName: form.fullName.trim(),
            email: form.email.trim() || null,
            roleCode: form.roleCode,
            departmentId: form.departmentId ? Number(form.departmentId) : null,
            isActive: form.isActive
          }
        })
        onSaved(t('admin.userSaved'))
      } else if (resetting) {
        await api('/admin/users/' + resetting.id + '/reset-password', {
          method: 'POST',
          body: { password: form.password }
        })
        onSaved(t('admin.passwordReset'))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const open = creating || editing !== null || resetting !== null
  const title = creating
    ? t('admin.addUser')
    : editing
      ? t('admin.editUser')
      : t('admin.resetPassword') + (resetting ? ' — @' + resetting.username : '')

  return (
    <Modal open={open} title={title} size="sm" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {(creating || editing) && (
          <>
            <div>
              <label className="label-base" htmlFor="user-username">{t('admin.username')}</label>
              <input
                id="user-username"
                className="input-base"
                value={form.username}
                onChange={(e) => set('username', e.target.value)}
                disabled={!creating}
                required
                autoComplete="off"
              />
            </div>
            <div>
              <label className="label-base" htmlFor="user-fullname">{t('admin.fullName')}</label>
              <input
                id="user-fullname"
                className="input-base"
                value={form.fullName}
                onChange={(e) => set('fullName', e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label-base" htmlFor="user-email">{t('admin.email')}</label>
              <input
                id="user-email"
                type="email"
                className="input-base"
                value={form.email}
                onChange={(e) => set('email', e.target.value)}
              />
            </div>
            <div>
              <label className="label-base" htmlFor="user-role">{t('admin.role')}</label>
              <select
                id="user-role"
                className="input-base"
                value={form.roleCode}
                onChange={(e) => set('roleCode', e.target.value)}
              >
                {roles.map((role) => (
                  <option key={role.code} value={role.code}>
                    {language === 'zh' ? role.nameZh : role.nameVi} ({role.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="user-department">{t('admin.department')}</label>
              <select
                id="user-department"
                className="input-base"
                value={form.departmentId}
                onChange={(e) => set('departmentId', e.target.value)}
              >
                <option value="">{t('admin.allDepartments')}</option>
                {departments.map((dept) => (
                  <option key={dept.id} value={String(dept.id)}>
                    {(language === 'zh' ? dept.nameZh : dept.nameVi) + ' (' + dept.code + ')'}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">{t('admin.departmentHint')}</p>
            </div>
          </>
        )}
        {creating && (
          <div>
            <label className="label-base" htmlFor="user-language">{t('admin.language')}</label>
            <select
              id="user-language"
              className="input-base"
              value={form.language}
              onChange={(e) => set('language', e.target.value === 'zh' ? 'zh' : 'vi')}
            >
              <option value="vi">Tiếng Việt</option>
              <option value="zh">简体中文</option>
            </select>
          </div>
        )}
        {editing && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} />
            {t('admin.active')}
          </label>
        )}
        {(creating || resetting) && (
          <div>
            <label className="label-base" htmlFor="user-password">{t('password.temporary')}</label>
            <input
              id="user-password"
              type="password"
              autoComplete="new-password"
              className="input-base"
              value={form.password}
              onChange={(e) => set('password', e.target.value)}
              required
            />
            <p className="mt-1 text-xs text-slate-500">{t('password.rules')}</p>
            <p className="mt-1 text-xs text-amber-700">
              {creating ? t('admin.tempPasswordHint') : t('admin.resetPasswordHint')}
            </p>
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">{error}</div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? t('action.saving') : t('action.save')}
          </button>
        </div>
      </form>
    </Modal>
  )
}

type Factory = { id: number; code: string; nameVi: string; nameZh: string }

/** Lets the admin set the plant name shown everywhere (e.g. the company name). */
function FactoryNames() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [items, setItems] = useState<Factory[]>([])
  const [savingId, setSavingId] = useState<number | null>(null)
  const load = useCallback(() => {
    api<{ items: Factory[] }>('/admin/factories').then((d) => setItems(d.items)).catch(() => setItems([]))
  }, [])
  useEffect(load, [load])
  const edit = (id: number, key: 'nameVi' | 'nameZh', value: string) =>
    setItems((list) => list.map((f) => (f.id === id ? { ...f, [key]: value } : f)))
  const save = async (f: Factory) => {
    setSavingId(f.id)
    try {
      await api('/admin/factories/' + f.id, { method: 'PATCH', body: { nameVi: f.nameVi, nameZh: f.nameZh } })
      notify('success', L('Đã lưu tên nhà máy ' + f.code, '已保存工厂名称 ' + f.code))
      load()
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    } finally {
      setSavingId(null)
    }
  }
  if (!items.length) return <EmptyState />
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead className="table-head">
          <tr>
            <th>{L('Mã', '代码')}</th>
            <th>{L('Tên tiếng Việt', '越文名称')}</th>
            <th>{L('Tên tiếng Trung', '中文名称')}</th>
            <th />
          </tr>
        </thead>
        <tbody className="table-body">
          {items.map((f) => (
            <tr key={f.id}>
              <td className="font-mono text-xs font-semibold text-navy-800">{f.code}</td>
              <td><input className="input-base" value={f.nameVi} onChange={(e) => edit(f.id, 'nameVi', e.target.value)} /></td>
              <td><input className="input-base" value={f.nameZh} onChange={(e) => edit(f.id, 'nameZh', e.target.value)} /></td>
              <td className="text-right">
                <button type="button" className="btn-primary" disabled={savingId === f.id || !f.nameVi.trim() || !f.nameZh.trim()} onClick={() => void save(f)}>
                  {L('Lưu', '保存')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const TABS = ['users', 'roles', 'factories', 'audit', 'settings'] as const
type Tab = (typeof TABS)[number]

export function Admin() {
  const { t, language } = useI18n()
  const [tab, setTab] = useState<Tab>('users')
  const [users, setUsers] = useState<AdminUser[]>([])
  const [roles, setRoles] = useState<AdminRole[]>([])
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [settings, setSettings] = useState<Setting[]>([])
  const [loading, setLoading] = useState(true)
  const { can } = useAuth()
  const { notify } = useToast()
  const canManageUsers = can('admin.users')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<AdminUser | null>(null)
  const [resetting, setResetting] = useState<AdminUser | null>(null)
  const [departments, setDepartments] = useState<Department[]>([])

  const reloadUsers = useCallback(() => {
    api<{ items: AdminUser[] }>('/admin/users').then((d) => setUsers(d.items)).catch(() => setUsers([]))
  }, [])

  const closeDialogs = () => {
    setCreating(false)
    setEditing(null)
    setResetting(null)
  }

  useEffect(() => {
    setLoading(true)
    const loaders = [
      api<{ items: AdminUser[] }>('/admin/users').then((d) => setUsers(d.items)).catch(() => setUsers([])),
      api<{ items: AdminRole[] }>('/admin/roles').then((d) => setRoles(d.items)).catch(() => setRoles([])),
      api<{ items: AuditLog[] }>('/admin/audit-logs').then((d) => setLogs(d.items)).catch(() => setLogs([])),
      api<{ items: Setting[] }>('/admin/settings').then((d) => setSettings(d.items)).catch(() => setSettings([])),
      api<MetaResponse>('/meta').then((d) => setDepartments(d.filters.departments)).catch(() => setDepartments([]))
    ]
    void Promise.all(loaders).finally(() => setLoading(false))
  }, [])

  const tabLabel: Record<Tab, string> = {
    users: t('admin.users'),
    roles: t('admin.roles'),
    factories: language === 'zh' ? '工厂名称' : 'Tên nhà máy',
    audit: t('admin.audit'),
    settings: t('admin.settings')
  }

  return (
    <div>
      <PageHeader title={t('admin.title')} subtitle={t('admin.subtitle')} />

      <UserDialogs
        roles={roles}
        departments={departments}
        creating={creating}
        editing={editing}
        resetting={resetting}
        onClose={closeDialogs}
        onSaved={(message) => {
          closeDialogs()
          notify('success', message)
          reloadUsers()
        }}
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            className={
              tab === item
                ? 'btn bg-navy-800 text-white'
                : 'btn border border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
            }
          >
            {tabLabel[item]}
          </button>
        ))}
        {tab === 'users' && canManageUsers && (
          <button type="button" className="btn-primary ml-auto" onClick={() => setCreating(true)}>
            {t('admin.addUser')}
          </button>
        )}
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">{t('loading')}</div>
        ) : tab === 'users' ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('admin.username')}</th>
                  <th>{t('admin.fullName')}</th>
                  <th>{t('admin.role')}</th>
                  <th>{t('admin.department')}</th>
                  <th>{t('admin.status')}</th>
                  <th>{t('admin.lastLogin')}</th>
                  {canManageUsers && <th className="text-right">{t('admin.action')}</th>}
                </tr>
              </thead>
              <tbody className="table-body">
                {users.map((user) => (
                  <tr key={user.id}>
                    <td className="font-mono text-xs font-semibold text-navy-800">{user.username}</td>
                    <td>
                      {user.fullName}
                      {user.isDemo && (
                        <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">DEMO</span>
                      )}
                    </td>
                    <td>{language === 'zh' ? user.roleNameZh : user.roleNameVi}</td>
                    <td className="text-xs">
                      {user.departmentId
                        ? (language === 'zh' ? user.departmentNameZh : user.departmentNameVi) ?? '#' + user.departmentId
                        : <span className="text-slate-400">{t('admin.allDepartments')}</span>}
                    </td>
                    <td>
                      <span className={user.isActive ? 'text-emerald-600' : 'text-slate-400'}>
                        {user.isActive ? t('admin.active') : t('admin.inactive')}
                      </span>
                      {user.mustChangePassword && (
                        <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                          {t('password.mustChange')}
                        </span>
                      )}
                    </td>
                    <td>{user.lastLoginAt ? formatDate(user.lastLoginAt) : '—'}</td>
                    {canManageUsers && (
                      <td className="whitespace-nowrap text-right">
                        <button type="button" className="btn btn-ghost !px-2 !py-1 text-xs" onClick={() => setEditing(user)}>
                          {t('action.edit')}
                        </button>
                        <button type="button" className="btn btn-ghost !px-2 !py-1 text-xs" onClick={() => setResetting(user)}>
                          {t('admin.resetPassword')}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === 'roles' ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('admin.role')}</th>
                  <th>{t('admin.description')}</th>
                  <th className="text-right">{t('admin.permissionCount')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {roles.map((role) => (
                  <tr key={role.id}>
                    <td>
                      <span className="font-semibold text-navy-900">{language === 'zh' ? role.nameZh : role.nameVi}</span>
                      <span className="ml-2 font-mono text-xs text-slate-400">{role.code}</span>
                    </td>
                    <td className="max-w-xl whitespace-normal text-slate-600">{role.description}</td>
                    <td className="text-right tabular-nums">{role.permissionCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === 'factories' ? (
          <FactoryNames />
        ) : tab === 'audit' ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('admin.action')}</th>
                  <th>{t('admin.entity')}</th>
                  <th>{t('admin.oldValue')}</th>
                  <th>{t('admin.newValue')}</th>
                  <th>{t('admin.fullName')}</th>
                  <th>{t('admin.lastLogin')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="font-mono text-xs font-semibold text-navy-800">{log.action}</td>
                    <td className="text-xs">
                      {log.entityType}
                      {log.entityId ? ' #' + log.entityId : ''}
                    </td>
                    <td className="max-w-xs truncate text-xs text-slate-500">{log.oldValue ?? '—'}</td>
                    <td className="max-w-xs truncate text-xs text-slate-700">{log.newValue ?? '—'}</td>
                    <td className="text-xs">{log.userName ?? '—'}</td>
                    <td className="text-xs">{formatDate(log.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('admin.key')}</th>
                  <th>{t('admin.value')}</th>
                  <th>{t('admin.description')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {settings.map((setting) => (
                  <tr key={setting.key}>
                    <td className="font-mono text-xs font-semibold text-navy-800">{setting.key}</td>
                    <td className="max-w-md truncate font-mono text-xs text-slate-600">
                      {typeof setting.value === 'string' ? setting.value : JSON.stringify(setting.value)}
                    </td>
                    <td className="max-w-md whitespace-normal text-xs text-slate-500">{setting.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && tab === 'users' && users.length === 0 && <EmptyState />}
      </div>
    </div>
  )
}
