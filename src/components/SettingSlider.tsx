export default function SettingSlider({ label, value, range, unit = '×', onChange }: {
  label: string
  value: number
  range: { min: number; max: number; step: number }
  unit?: string
  onChange: (value: number) => void
}) {
  return (
    <label style={{ display: 'grid', gridTemplateColumns: '72px 1fr 34px', alignItems: 'center', gap: 6 }}>
      {label}
      <input
        type="range" min={range.min} max={range.max} step={range.step} value={value}
        onChange={event => onChange(Number(event.target.value))}
        style={{ width: '100%', minWidth: 0, margin: 0, cursor: 'pointer' }}
      />
      <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{value}{unit}</span>
    </label>
  )
}
