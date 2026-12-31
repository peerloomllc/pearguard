import { useTheme } from '../../theme.js';

export default function Input({ label, error, style, inputStyle, ...props }) {
  const { colors, typography, spacing, radius } = useTheme();

  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, ...style }}>
      {label && <span style={{ ...typography.caption, color: colors.text.secondary }}>{label}</span>}
      <input
        style={{
          padding: `${spacing.sm + 2}px`,
          backgroundColor: colors.surface.input,
          border: `1px solid ${error ? colors.error : colors.edge}`,
          borderRadius: `${radius.md}px`,
          color: colors.text.primary,
          outline: 'none',
          ...typography.body,
          fontSize: '16px',
          minHeight: '44px',
          boxSizing: 'border-box',
          ...inputStyle,
        }}
        {...props}
      />
      {error && <span style={{ ...typography.caption, color: colors.error }}>{error}</span>}
    </label>
  );
}
