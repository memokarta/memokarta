import { useText, type Translate } from '@/lib/locale'

export const scopeNames = (t: Translate): Record<string, string> => ({
  'knowledge:read': t(
    'Read accessible boards, files and documents',
    'Читать доступные доски, файлы и документы',
  ),
  'knowledge:write': t(
    'Create and edit content',
    'Создавать и изменять материалы',
  ),
  'assets:write': t('Upload files', 'Загружать файлы'),
  'requests:manage': t(
    'Claim and resolve requests',
    'Принимать и выполнять запросы',
  ),
  'automations:manage': t(
    'Manage automation rules',
    'Управлять правилами автоматизации',
  ),
})

type Props = {
  scopes: string[]
  choose: (values: string[]) => void
  available?: string[]
}

export function Permissions({ scopes, choose, available }: Props) {
  const t = useText()
  const labels = scopeNames(t)

  return (
    <div className="stack gap-3 text-left">
      {(available ?? Object.keys(labels)).map((scope) => (
        <label key={scope} className="row">
          <input
            type="checkbox"
            checked={scopes.includes(scope)}
            disabled={scope === 'knowledge:read'}
            onChange={(event) =>
              choose(
                event.target.checked
                  ? [...scopes, scope]
                  : scopes.filter((s) => s !== scope),
              )
            }
          />
          {labels[scope]}
        </label>
      ))}
    </div>
  )
}
