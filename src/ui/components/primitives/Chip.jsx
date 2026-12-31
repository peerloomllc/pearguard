import { useTheme } from '../../theme.js';

// One choice out of several. Filled when picked.
export default function Chip({ active, style, children, ...props }) {
  const { colors, typography, spacing, radius } = useTheme();

  return (
    <button
      type="button"
      aria-pressed={!!active}
      style={{
        minWidth: '44px',
        minHeight: '44px',
        padding: `0 ${spacing.md}px`,
        borderRadius: `${radius.full}px`,
        border: `1px solid ${active ? colors.primary : colors.edge}`,
        backgroundColor: active ? colors.primary : 'transparent',
        color: active ? colors.text.onColor : colors.text.primary,
        cursor: 'pointer',
        ...typography.body,
        fontWeight: active ? '700' : '400',
        ...style,
      }}
      {...props}
    >
      {children}
    </button>
  );
}
