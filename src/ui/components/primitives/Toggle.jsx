import { useTheme } from '../../theme.js';

export default function Toggle({ checked, onChange, style, ariaLabel }) {
  const { colors } = useTheme();

  const trackW = 44;
  const trackH = 24;
  const thumbSize = 20;
  const offset = checked ? trackW - thumbSize - 2 : 2;

  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => { window.callBare('haptic:tap'); onChange(!checked); }}
      style={{
        display: 'flex',
        alignItems: 'center',
        flexShrink: 0,
        height: '44px',
        padding: 0,
        border: 'none',
        background: 'none',
        cursor: 'pointer',
        ...style,
      }}
    >
      <span
        style={{
          position: 'relative',
          width: `${trackW}px`,
          height: `${trackH}px`,
          borderRadius: `${trackH / 2}px`,
          backgroundColor: checked ? colors.primary : colors.edge,
          transition: 'background-color 0.2s',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: '2px',
            left: `${offset}px`,
            width: `${thumbSize}px`,
            height: `${thumbSize}px`,
            borderRadius: '50%',
            backgroundColor: '#FFFFFF',
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
            transition: 'left 0.2s',
          }}
        />
      </span>
    </button>
  );
}
