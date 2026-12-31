import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../theme.js';
import { useWindowKeys } from '../../useWindowKeys.js';

// The app's one kind of pop-up: a centered card with a title, a text and one or two buttons.
// role: 'alertdialog' for errors.
// atTop: for a pop-up with a text field, so the keyboard does not cover it.
export default function Modal({ visible, ...props }) {
  return visible ? <Window {...props} /> : null;
}

// The part of the page above the keyboard, or null when the keyboard is closed.
function useAboveKeyboard() {
  const [shown, setShown] = useState(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    // Zoomed in, the part shown is smaller too: leave the pop-up as it is.
    const fit = () => {
      if (vv.scale > 1.01) return;
      setShown(document.documentElement.clientHeight - vv.height > 100 ? { top: vv.offsetTop, height: vv.height } : null);
    };
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); };
  }, []);
  return shown;
}

function Window({ onClose, title, children, footer, atTop, role = 'dialog' }) {
  const { colors, typography, spacing, radius } = useTheme();
  const box = useRef(null);
  const id = useId();
  const shown = useAboveKeyboard();
  useWindowKeys(box, onClose);

  return createPortal(
    <div
      style={{
        position: 'fixed',
        left: 0, right: 0,
        top: shown ? `${shown.top}px` : 0,
        height: shown ? `${shown.height}px` : '100%',
        backgroundColor: 'rgba(0,0,0,0.6)',
        display: 'flex',
        alignItems: atTop ? 'flex-start' : 'center',
        justifyContent: 'center',
        padding: `calc(env(safe-area-inset-top, 0px) + ${spacing.base}px) ${spacing.xl}px calc(env(safe-area-inset-bottom, 0px) + ${spacing.base}px)`,
        zIndex: 600,
      }}
      onClick={onClose}
    >
      <div
        ref={box}
        data-popup
        tabIndex={-1}
        role={role}
        aria-modal="true"
        aria-labelledby={`${id}t`}
        aria-describedby={`${id}d`}
        style={{
          outline: 'none',
          backgroundColor: colors.surface.card,
          borderRadius: `${radius.xl}px`,
          padding: `${spacing.xl}px`,
          maxWidth: '360px',
          width: '100%',
          maxHeight: '100%',
          overflowY: 'auto',
          border: `1px solid ${colors.border}`,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div id={`${id}t`} style={{ ...typography.heading, color: colors.text.primary, marginBottom: `${spacing.base}px`, textAlign: 'center' }}>
          {title}
        </div>
        <div id={`${id}d`} style={{ color: colors.text.secondary, ...typography.body }}>
          {children}
        </div>
        {footer && (
          <div style={{ display: 'flex', gap: `${spacing.sm}px`, marginTop: `${spacing.base}px`, justifyContent: 'center' }}>
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
