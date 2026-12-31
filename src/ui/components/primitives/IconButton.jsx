import Icon from '../../icons.js';

// A picture as a button: 44 px to tap, whatever the size of the picture.
// label is what a screen reader says.
export default function IconButton({ name, label, size = 20, color, weight, style, ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      style={{
        width: '44px',
        height: '44px',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        border: 'none',
        background: 'none',
        cursor: 'pointer',
        ...style,
      }}
      {...props}
    >
      <Icon name={name} size={size} color={color} weight={weight} />
    </button>
  );
}
