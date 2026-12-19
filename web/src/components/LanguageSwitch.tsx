import clsx from 'clsx'
import { useI18n, type Language } from '../i18n'
import { IconGlobe } from './Icons'

export function LanguageSwitch({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage } = useI18n()
  const options: Array<{ code: Language; label: string; sub: string }> = [
    { code: 'vi', label: 'VI', sub: 'Tiếng Việt' },
    { code: 'zh', label: '中文', sub: '简体中文' }
  ]

  return (
    <div className="flex items-center gap-1.5">
      {!compact && <IconGlobe size={16} className="text-slate-400" />}
      <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
        {options.map((option) => (
          <button
            key={option.code}
            type="button"
            onClick={() => setLanguage(option.code)}
            title={option.sub}
            className={clsx(
              'rounded-md px-2.5 py-1 text-xs font-semibold transition',
              language === option.code
                ? 'bg-white text-navy-800 shadow-sm'
                : 'text-slate-500 hover:text-navy-700'
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}
