import { useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useText } from '@/lib/locale'
import { languages } from './syntax'

export function SyntaxInput({
  value,
  change,
}: {
  value: string
  change: (language: string) => void
}) {
  const t = useText()
  const id = useId()
  const { data } = useQuery({
    queryKey: ['syntax', 'catalog'],
    queryFn: languages,
    staleTime: Infinity,
  })

  return (
    <>
      <input
        className="syntax-input"
        aria-label={t('Syntax', 'Подсветка синтаксиса')}
        placeholder={t('Plain text', 'Обычный текст')}
        value={value}
        list={id}
        maxLength={32}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => change(event.target.value)}
      />
      <datalist id={id}>
        <option value="text">{t('Plain text', 'Обычный текст')}</option>
        <option value="diff">{t('Diff', 'Сравнение')}</option>
        {data?.map(({ id, name, aliases }) => (
          <option value={id} key={id}>
            {[name, ...(aliases ?? [])].join(' · ')}
          </option>
        ))}
      </datalist>
    </>
  )
}
