// Small pieces shared by the job feed and the tracker: a company "logo" tile
// and short tags guessed from the job title.
import { companyColour, titleTags } from './jobUtils.js'

export function CompanyLogo({ company, size = 40 }) {
  const initial = (company || '?').trim().charAt(0).toUpperCase() || '?'
  return (
    <div
      className="co-logo"
      style={{ background: companyColour(company), width: size, height: size, fontSize: size * 0.45 }}
      aria-hidden="true"
    >
      {initial}
    </div>
  )
}

export function TitleTags({ title, remote, source }) {
  const tags = titleTags(title)
  if (!tags.length && !remote && !source) return null
  return (
    <div className="chips">
      {tags.map((tag) => (
        <span key={tag} className="chip">
          {tag}
        </span>
      ))}
      {remote && <span className="chip plain">Remote</span>}
      {source && <span className="chip plain">{source}</span>}
    </div>
  )
}
