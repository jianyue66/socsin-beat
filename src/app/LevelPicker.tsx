type LevelOption = { id: string; title: string; subtitle: string; source: '内置' | '导入' }

export function LevelPicker({ levels, selectedId, query, onQuery, onSelect, onPreview }: {
  levels: LevelOption[]
  selectedId: string
  query: string
  onQuery: (query: string) => void
  onSelect: (id: string) => void
  onPreview: (id: string | null) => void
}) {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
  const words = normalize(query).trim().split(/\s+/).filter(Boolean)
  const matches = levels.filter(({ title, subtitle, source }) => {
    const text = normalize(`${title} ${subtitle} ${source}`)
    return words.every((word) => text.includes(word))
  })

  return <section className="level-picker" aria-labelledby="level-search-label">
    <label className="menu-label" id="level-search-label" htmlFor="level-search">搜索关卡</label>
    <div data-menu-row data-menu-search-row>
      <input id="level-search" type="search" data-menu-search value={query} onChange={(event) => onQuery(event.target.value)}
        placeholder="输入曲名、副标题或来源" aria-controls="level-options" />
    </div>
    <p className="level-search-count" role="status">{matches.length ? `显示 ${matches.length} / ${levels.length} 个关卡` : '没有匹配的关卡，请尝试其他关键词。'}</p>
    <ul className="level-options" id="level-options" aria-label="关卡搜索结果">
      {matches.map((item) => <li key={item.id} className="menu-row" data-menu-row>
        <button type="button" aria-pressed={item.id === selectedId} onClick={() => onSelect(item.id)}
          onFocus={() => onPreview(item.id)} onBlur={() => onPreview(null)}>
          <span className="level-option-title">{item.title}</span>
          <span className="level-option-source">{item.source}</span>
        </button>
      </li>)}
    </ul>
  </section>
}
