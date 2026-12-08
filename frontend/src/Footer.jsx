// Team list (was a pair of stray <li>s in index.html)
const TEAM = [
  { name: 'Dylan Wu', role: 'DevOps' },
  { name: 'Lina Romero', role: 'API' },
  { name: 'Ebulo', role: 'Database' },
  { name: 'Johnny Zhu', role: 'Worker + AI' },
  { name: 'Joshua', role: 'Research' },
  { name: 'Ayomide', role: 'Frontend' },
]

function Footer() {
  return (
    <footer className="footer">
      <p>TailorMade · INST347 group project</p>
      <ul className="team">
        {TEAM.map((person) => (
          <li key={person.name}>
            {person.name} <span className="job-meta">({person.role})</span>
          </li>
        ))}
      </ul>
    </footer>
  )
}

export default Footer
