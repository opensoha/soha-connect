import { SearchOutlined } from '@ant-design/icons'
import { Input } from 'antd'
import { useText } from '@/i18n'

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase()
}

function inOrder(name: string, term: string) {
  let offset = 0
  for (const character of term) {
    const index = name.indexOf(character, offset)
    if (index < 0) return false
    offset = index + character.length
  }
  return true
}

export function catalogMatcher(query: string) {
  const terms = normalize(query).split(/\s+/).filter(Boolean)
  return (name: string, ...fields: (string | undefined)[]) => {
    if (!terms.length) return true
    const title = normalize(name)
    const details = normalize(fields.join('\n'))
    return terms.every((term) => inOrder(title, term) || details.includes(term))
  }
}

export function CatalogSearch({ scope, value, onChange }: {
  scope: 'apps' | 'software'
  value: string
  onChange: (value: string) => void
}) {
  const text = useText()
  const label = scope === 'apps' ? text.portalSearch : text.softwareSearch

  return (
    <Input
      allowClear
      aria-label={label}
      autoComplete="off"
      className="catalog-search"
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && value) {
          event.stopPropagation()
          onChange('')
        }
      }}
      placeholder={label}
      prefix={<SearchOutlined />}
      value={value}
    />
  )
}
