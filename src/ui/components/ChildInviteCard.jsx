import React, { useEffect, useRef } from 'react';
import { useTheme } from '../theme.js';
import Button from './primitives/Button.jsx';
import IconButton from './primitives/IconButton.jsx';
import QRCode from 'qrcode';
import { useInviteEnded } from './useInviteEnded.js';
import { t } from '../../i18n.js'

export default function ChildInviteCard({ invite, onRenew, onConnected, onDismiss }) {
  const { colors, typography, spacing, radius, shadow } = useTheme();
  const ended = useInviteEnded(invite);
  const canvasRef = useRef(null);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  useEffect(() => {
    return window.onBareEvent('peer:paired', (data) => {
      onConnectedRef.current?.(data);
    });
  }, []);

  useEffect(() => {
    if (invite?.inviteLink && canvasRef.current) {
      QRCode.toCanvas(canvasRef.current, invite.inviteLink, {
        width: 200,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' },
      }).catch(console.error);
    }
  }, [invite]);

  const handleShare = () => {
    if (!invite?.inviteLink) return;
    window.callBare('haptic:tap');
    window.callBare('share:text', {
      text: `Tap this link on the parent device to pair with PearGuard:\n\n${invite.inviteLink}`,
    });
  };

  const cardStyle = {
    position: 'relative',
    backgroundColor: colors.surface.card,
    border: `1px solid ${colors.border}`,
    borderRadius: `${radius.lg}px`,
    padding: `${spacing.base}px`,
    marginBottom: `${spacing.md}px`,
    boxShadow: shadow,
  };

  if (ended) {
    return (
      <div style={cardStyle}>
        <p style={{ ...typography.body, color: colors.text.primary, margin: 0, marginBottom: `${spacing.md}px`, textAlign: 'center' }}>{t('This code has ended.')}</p>
        <div style={{ display: 'flex', gap: `${spacing.sm}px` }}>
          <Button variant="secondary" style={{ flex: 1 }} onClick={onDismiss}>{t('Cancel')}</Button>
          <Button style={{ flex: 1 }} onClick={onRenew}>{t('New code')}</Button>
        </div>
      </div>
    );
  }

  return (
    <div style={cardStyle}>
      <h3 style={{ ...typography.subheading, color: colors.text.primary, fontWeight: '600', margin: 0, marginBottom: `${spacing.sm}px`, textAlign: 'center' }}>
        {t('Pair with Parent')}
      </h3>
      <IconButton
        name="X"
        label={t('Dismiss invite')}
        color={colors.text.muted}
        onClick={onDismiss}
        style={{ position: 'absolute', top: `${spacing.xs}px`, right: `${spacing.xs}px` }}
      />

      <p style={{ ...typography.caption, color: colors.text.secondary, margin: 0, marginBottom: `${spacing.base}px`, textAlign: 'center' }}>
        {t('Scan this QR code on the parent\'s device.')}
      </p>

      <div style={{
        display: 'flex', justifyContent: 'center',
        marginBottom: `${spacing.base}px`, padding: `${spacing.md}px`,
        backgroundColor: '#ffffff', borderRadius: `${radius.md}px`,
      }}>
        <canvas ref={canvasRef} />
      </div>

      <p style={{ ...typography.caption, color: colors.text.secondary, margin: 0, marginBottom: `${spacing.sm}px`, textAlign: 'center' }}>
        {t('Or share the link directly (for devices without a camera):')}
      </p>

      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: `${spacing.base}px` }}>
        <Button variant="secondary" icon="ShareNetwork" onClick={handleShare}>{t('Share Link')}</Button>
      </div>

      <p style={{ ...typography.caption, color: colors.text.muted, fontStyle: 'italic', margin: 0, textAlign: 'center' }}>
        {t('Waiting for parent to scan... Works once, for 15 minutes.')}
      </p>
    </div>
  );
}
