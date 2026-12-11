// Helpers shared by the job feed and the tracker.

const TAG_RULES = [
  [/full[\s-]?stack/, 'Full stack'],
  [/back[\s-]?end|infrastructure|platform/, 'Backend'],
  [/front[\s-]?end/, 'Frontend'],
  [/\bdata\b/, 'Data'],
  [/machine learning|\bml\b|\bai\b/, 'ML / AI'],
  [/engineer|developer|\bswe\b/, 'SWE'],
  [/analyst/, 'Analyst'],
]

// "Full Stack Engineer Intern" -> ["Full stack", "SWE", "Intern"]
export function titleTags(title) {
  const t = (title || '').toLowerCase()
  const tags = TAG_RULES.filter(([pattern]) => pattern.test(t)).map(([, label]) => label)
  if (/\bintern(ship)?\b|co-?op/.test(t)) tags.push('Intern')
  else if (/new grad|graduate|junior|\bjr\b|entry|associate|early career|\bi\b/.test(t)) tags.push('Entry level')
  else if (/senior|\bsr\b|staff|principal|\blead\b/.test(t)) tags.push('Senior')
  return tags
}

export function formatDate(isoString) {
  if (!isoString) return ''
  return new Date(isoString).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
