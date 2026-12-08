import { useEffect, useState } from 'react'
import { EMPTY_FILTERS, SOURCES, fromSaved, getSavedFilters, saveFilter } from './filtersApi.js'

// Search form for the job feed, plus a picker for saved filters.
// Calls onApply(filters) when the user searches or loads a saved filter.
function FilterBar({ filters, onApply }) {
  const [draft, setDraft] = useState(filters)
  const [saved, setSaved] = useState([])
  const [savedError, setSavedError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    getSavedFilters()
      .then(setSaved)
      // No saved filters yet (or the endpoint isn't deployed): just hide the picker
      .catch(() => setSaved([]))
  }, [])

  function update(key, value) {
    setDraft((d) => ({ ...d, [key]: value }))
  }

  function submit(e) {
    e.preventDefault()
    onApply({ ...draft })
  }

  function clear() {
    setDraft(EMPTY_FILTERS)
    onApply(EMPTY_FILTERS)
  }

  function load(id) {
    const filter = saved.find((f) => String(f.id) === id)
    if (!filter) return
    const next = { ...EMPTY_FILTERS, ...fromSaved(filter) }
    setDraft(next)
    onApply(next)
    setMessage(`Loaded "${filter.name}"`)
  }

  async function save() {
    const name = window.prompt('Name this filter', draft.q || 'My search')
    if (!name || !name.trim()) return
    setSaving(true)
    setMessage(null)
    setSavedError(null)
    try {
      const created = await saveFilter(name.trim(), draft)
      setSaved((list) => [...list, created])
      setMessage(`Saved "${created.name ?? name.trim()}"`)
    } catch (err) {
      setSavedError(`Couldn't save filter: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="filter-bar" onSubmit={submit}>
      <div className="filter-fields">
        <label>
          Keyword
          <input
            type="search"
            value={draft.q}
            onChange={(e) => update('q', e.target.value)}
            placeholder="e.g. engineer"
          />
        </label>
        <label>
          Location
          <input
            type="text"
            value={draft.location}
            onChange={(e) => update('location', e.target.value)}
            placeholder="e.g. Seattle, Remote"
          />
        </label>
        <label>
          Min score
          <input
            type="number"
            min="0"
            max="100"
            step="5"
            value={draft.minScore}
            onChange={(e) => update('minScore', e.target.value)}
            placeholder="0–100"
          />
        </label>
        <label>
          Source
          <select value={draft.source} onChange={(e) => update('source', e.target.value)}>
            {SOURCES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="filter-actions">
        <button type="submit">Search</button>
        <button type="button" className="secondary" onClick={clear}>
          Clear
        </button>
        <button type="button" className="secondary" onClick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save filter'}
        </button>
        {saved.length > 0 && (
          <select
            value=""
            onChange={(e) => load(e.target.value)}
            aria-label="Load a saved filter"
          >
            <option value="">Saved filters…</option>
            {saved.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        )}
        {message && <span className="job-meta">{message}</span>}
      </div>
      {savedError && <p className="error">{savedError}</p>}
    </form>
  )
}

export default FilterBar
