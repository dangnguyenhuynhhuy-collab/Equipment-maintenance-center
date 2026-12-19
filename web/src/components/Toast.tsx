import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'

type ToastKind = 'success' | 'error' | 'info'
type Toast = { id: number; kind: ToastKind; message: string }

type ToastValue = {
  notify: (kind: ToastKind, message: string) => void
}

const ToastContext = createContext<ToastValue | null>(null)

let counter = 0

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const notify = useCallback((kind: ToastKind, message: string) => {
    counter += 1
    const id = counter
    setToasts((current) => [...current, { id, kind, message }])
    setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id))
    }, 4200)
  }, [])

  const value = useMemo(() => ({ notify }), [notify])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[min(92vw,380px)] flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            data-testid="toast"
            className={clsx(
              'pointer-events-auto rounded-lg border px-4 py-3 text-sm shadow-panel animate-fadeUp',
              toast.kind === 'success' && 'border-emerald-200 bg-emerald-50 text-emerald-800',
              toast.kind === 'error' && 'border-red-200 bg-red-50 text-red-800',
              toast.kind === 'info' && 'border-slate-200 bg-white text-slate-700'
            )}
          >
            {toast.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastValue {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside ToastProvider')
  return ctx
}
