import { useTheme } from '../../theme.js';

// atTop: for a pop-up with a text field, so the keyboard does not cover it.
export default function Modal({ visible, onClose, title, children, footer, atTop }) {
  const { colors, typography, spacing, radius } = useTheme();

  if (!visible) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.6)',
        display: 'flex',
        alignItems: atTop ? 'flex-start' : 'center',
        justifyContent: 'center',
        padding: `${spacing.xl}px`,
        zIndex: 100,
      }}
      onClick={onClose}
    >
      <div
        style={{
          backgroundColor: colors.surface.card,
          borderRadius: `${radius.xl}px`,
          padding: `${spacing.xl}px`,
          maxWidth: '360px',
          width: '100%',
          border: `1px solid ${colors.border}`,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {title && (
          <div style={{ ...typography.heading, color: colors.text.primary, marginBottom: `${spacing.base}px`, textAlign: 'center' }}>
            {title}
          </div>
        )}
        <div style={{ color: colors.text.secondary, ...typography.body }}>
          {children}
        </div>
        {footer && (
          <div style={{ display: 'flex', gap: `${spacing.sm}px`, marginTop: `${spacing.base}px`, justifyContent: 'center' }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
