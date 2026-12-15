const LINK_STYLE = { color: 'inherit', textDecoration: 'underline' }

export default function Credits() {
  return (
    <details style={{
      marginTop: 'auto', flexShrink: 0, padding: '10px 18px',
      borderTop: '1px solid var(--border2)', fontSize: 11, lineHeight: 1.5, color: 'var(--text3)',
    }}>
      <summary style={{ cursor: 'pointer' }}>Viri in licence</summary>
      <p style={{ margin: '6px 0 0' }}>
        <a href="https://skfb.ly/6sUFy" target="_blank" rel="noreferrer" style={LINK_STYLE}>
          "Generic passenger car pack"
        </a>
        {' '}by Comrade1280 is licensed under{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" style={LINK_STYLE}>
          Creative Commons Attribution 4.0
        </a>.
      </p>
      <p style={{ margin: '4px 0 0' }}>
        Spremembe: uporabljen je en avtomobil iz paketa, pretvorjen v OBJ, s prilagojenimi materiali.
      </p>
    </details>
  )
}
