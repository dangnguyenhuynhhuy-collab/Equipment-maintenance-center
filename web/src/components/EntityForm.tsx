import type { TranslationKey } from '../i18n'
import { useI18n } from '../i18n'

export type FieldDef = {
  name: string
  labelKey: TranslationKey
  type: 'text' | 'number' | 'date' | 'select' | 'textarea'
  required?: boolean
  options?: Array<{ value: string; label: string }>
  span?: 1 | 2
  hint?: string
  step?: string
}

export function EntityForm({
  fields,
  values,
  errors,
  onChange
}: {
  fields: FieldDef[]
  values: Record<string, string>
  errors: Record<string, string>
  onChange: (name: string, value: string) => void
}) {
  const { t, language } = useI18n()

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {fields.map((field) => {
        const error = errors[field.name]
        const label = t(field.labelKey)
        const inputClass =
          'input-base ' + (error ? '!border-red-400 focus:!border-red-500 focus:!ring-red-100' : '')
        return (
          <div key={field.name} className={field.span === 2 ? 'sm:col-span-2' : ''}>
            <label className="label-base" htmlFor={'field-' + field.name}>
              {label}
              {field.required && <span className="ml-0.5 text-red-500">*</span>}
            </label>
            {field.type === 'select' ? (
              <select
                id={'field-' + field.name}
                className={inputClass}
                value={values[field.name] ?? ''}
                onChange={(event) => onChange(field.name, event.target.value)}
              >
                <option value="">{language === 'zh' ? '请选择' : '— Chọn —'}</option>
                {(field.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : field.type === 'textarea' ? (
              <textarea
                id={'field-' + field.name}
                rows={3}
                className={inputClass}
                value={values[field.name] ?? ''}
                onChange={(event) => onChange(field.name, event.target.value)}
              />
            ) : (
              <input
                id={'field-' + field.name}
                type={field.type}
                step={field.step}
                className={inputClass}
                value={values[field.name] ?? ''}
                onChange={(event) => onChange(field.name, event.target.value)}
              />
            )}
            {error ? (
              <p className="mt-1 text-xs text-red-600">{error}</p>
            ) : field.hint ? (
              <p className="mt-1 text-xs text-slate-400">{field.hint}</p>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
