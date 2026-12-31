import { useTheme } from '../../theme.js';

// Filled when connected, an empty ring when not.
export default function StatusDot({ online }) {
  const { colors } = useTheme();

  return (
    <span
      style={{
        width: '10px',
        height: '10px',
        boxSizing: 'border-box',
        borderRadius: '50%',
        flexShrink: 0,
        backgroundColor: online ? colors.success : 'transparent',
        border: `2px solid ${online ? colors.success : colors.text.muted}`,
      }}
    />
  );
}
