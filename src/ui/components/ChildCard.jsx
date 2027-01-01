import React from 'react';
import { useTheme } from '../theme.js';
import { clock } from '../time.js';
import Avatar from './Avatar.jsx';
import Icon from '../icons.js';
import Badge from './primitives/Badge.jsx';
import StatusDot from './primitives/StatusDot.jsx';
import { t } from '../../i18n.js'

function formatSeconds(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${seconds}s`;
}

// "5m ago", "2h ago", "3d ago" for when an offline child was last connected.
function lastSeenAgo(ts) {
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return t('just now');
  if (mins < 60) return t('{n}m ago', { n: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t('{n}h ago', { n: hrs });
  return t('{n}d ago', { n: Math.floor(hrs / 24) });
}

export default function ChildCard({ child, onPress, onLockToggle, onGrant, tourId }) {
  const { colors, typography, spacing, radius, shadow } = useTheme();
  const {
    displayName, isOnline, currentApp, currentAppIcon, todayScreenTimeSeconds,
    bypassAlerts, pendingApprovals, pendingTimeRequests, locked, lockUntil, screenTime,
    policyPending, leaveEffectiveAt,
  } = child;

  // The child asked to remove supervision. Nothing else on this card matters
  // more, and the parent has until this moment to say no.
  const leavingAt = leaveEffectiveAt > Date.now() ? leaveEffectiveAt : null;

  // A timed lock ends by itself, and when it ends is the one thing a parent
  // cannot work out from the lock icon alone.
  const lockEndsAt = locked && lockUntil > Date.now() ? lockUntil : null;

  // Only meaningful once a cap is set; limitSeconds is 0 otherwise (#179).
  const hasBudget = screenTime && screenTime.limitSeconds > 0;
  const timeLeft = hasBudget ? screenTime.remainingSeconds : null;

  const hasAlerts = bypassAlerts > 0 || pendingApprovals > 0 || pendingTimeRequests > 0;
  const isPaused = child.pauseUntil && Date.now() < child.pauseUntil;

  // What the child's phone last said about its own protection. Older versions and PCs
  // do not say, so only a clear "off" counts.
  const protection = child.protection || {};

  let statusText = t('All good');
  let statusColor = colors.success;
  if (leavingAt) {
    const hours = Math.max(1, Math.round((leavingAt - Date.now()) / 3600000));
    statusText = t('Asked to remove supervision, in {n}h', { n: hours });
    statusColor = colors.error;
  } else if (protection.blocking === false) {
    statusText = t('App blocking is off');
    statusColor = colors.error;
  } else if (protection.usage === false) {
    statusText = t('Time limits are off');
    statusColor = colors.error;
  } else if (lockEndsAt) {
    statusText = t('Locked until {time}', { time: clock(lockEndsAt) });
    statusColor = colors.error;
  } else if (bypassAlerts > 0) {
    statusText = t(bypassAlerts === 1 ? '1 new alert' : '{n} new alerts', { n: bypassAlerts });
    statusColor = colors.error;
  } else if (pendingApprovals > 0) {
    statusText = t(pendingApprovals === 1 ? '1 pending approval' : '{n} pending approvals', { n: pendingApprovals });
    statusColor = colors.secondary;
  } else if (pendingTimeRequests > 0) {
    statusText = t(pendingTimeRequests === 1 ? '1 time request' : '{n} time requests', { n: pendingTimeRequests });
    statusColor = colors.primary;
  } else if (!isOnline) {
    statusText = policyPending ? t('Not connected, new rules are waiting') : t('Not connected');
    statusColor = colors.text.secondary;
  } else if (isPaused) {
    // Free-time / holiday pause — surface it so a parent sees enforcement is off.
    statusText = t('Free time (protection paused)');
    statusColor = colors.secondary;
  } else if (protection.admin === false) {
    statusText = t('PearGuard can be uninstalled');
    statusColor = colors.text.secondary;
  } else if (policyPending) {
    // The child has not confirmed the rules we hold. A parent who changes a rule
    // while the phone is off used to get no signal at all, and "All good" over a
    // change that has not landed is the worst of the options.
    statusText = t('Waiting for {name}\'s phone', { name: displayName });
    statusColor = colors.text.secondary;
  }

  // Two buttons that act on the child's phone at once, so they are wide, named and
  // apart from each other.
  const actionStyle = {
    flex: 1, minWidth: 0, minHeight: '44px',
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: `${spacing.sm}px`,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    border: `1px solid ${colors.edge}`,
    borderRadius: `${radius.md}px`,
    background: 'none',
    cursor: 'pointer',
    ...typography.body, fontWeight: '600', color: colors.text.primary,
  };

  return (
    <div
      style={{
        backgroundColor: colors.surface.card,
        border: `1px solid ${colors.border}`,
        borderRadius: `${radius.lg}px`,
        marginBottom: `${spacing.md}px`,
        boxShadow: shadow,
      }}
      data-tour-id={tourId}
    >
      <button
        style={{
          display: 'block', width: '100%', textAlign: 'left',
          background: 'none', border: 'none',
          padding: `${spacing.base}px ${spacing.base}px ${spacing.md}px`,
          cursor: 'pointer',
        }}
        onClick={onPress}
        aria-label={t('Open {name}', { name: displayName })}
      >
      <div style={{ display: 'flex', alignItems: 'center', gap: `${spacing.md}px`, marginBottom: `${spacing.sm}px` }}>
        <Avatar avatar={child.avatarThumb} name={displayName} size={32} />
        <StatusDot online={isOnline} />
        <span style={{
          ...typography.subheading, color: colors.text.primary, fontWeight: '600', flex: 1,
          minWidth: 0, overflowWrap: 'anywhere',
        }}>
          {displayName}
        </span>
        {!isOnline && child.lastSeen ? (
          <span style={{ ...typography.caption, color: colors.text.muted, whiteSpace: 'nowrap', flexShrink: 0 }}>
            {t('seen {time}', { time: lastSeenAgo(child.lastSeen) })}
          </span>
        ) : null}
      </div>
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: `${spacing.sm}px`,
        ...typography.caption, color: statusColor, marginBottom: `${spacing.xs}px`,
      }}>
        <span>{statusText}</span>
        {hasAlerts && (
          <span style={{ display: 'flex', gap: `${spacing.xs}px`, flexShrink: 0 }}>
            {bypassAlerts > 0 && <Badge color={colors.error}>{bypassAlerts}</Badge>}
            {pendingApprovals > 0 && <Badge color={colors.secondary}>{pendingApprovals}</Badge>}
            {pendingTimeRequests > 0 && <Badge color={colors.primary}>{pendingTimeRequests}</Badge>}
          </span>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', ...typography.caption, color: colors.text.secondary }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: `${spacing.xs}px` }}>
          {currentAppIcon && <img src={`data:image/webp;base64,${currentAppIcon}`} style={{ width: '16px', height: '16px', borderRadius: '3px' }} />}
          {currentApp || t('No active app')}
        </span>
        <span>{t('{time} today', { time: formatSeconds(todayScreenTimeSeconds || 0) })}</span>
      </div>
      {hasBudget && (
        <div style={{
          display: 'flex', justifyContent: 'space-between', marginTop: `${spacing.xs}px`,
          ...typography.caption,
          color: timeLeft === 0 ? colors.error : colors.text.secondary,
        }}>
          <span>{t('Screen time left')}</span>
          <span style={{ fontWeight: '600', color: timeLeft === 0 ? colors.error : colors.primary }}>
            {timeLeft === 0 ? t('None left') : formatSeconds(timeLeft)}
            {screenTime.bonusSeconds > 0 ? ' ' + t('(+{time} granted)', { time: formatSeconds(screenTime.bonusSeconds) }) : ''}
          </span>
        </div>
      )}
      </button>
      <div style={{ display: 'flex', gap: `${spacing.base}px`, padding: `0 ${spacing.base}px ${spacing.base}px` }}>
        {onGrant && (
          <button style={actionStyle} onClick={onGrant} aria-label={t('Give {name} bonus time', { name: displayName })}>
            <Icon name="Clock" size={18} color={colors.text.secondary} />
            {t('Bonus time')}
          </button>
        )}
        <button style={actionStyle} onClick={onLockToggle} aria-label={locked ? t('Unlock {name}', { name: displayName }) : t('Lock {name}', { name: displayName })}>
          <Icon
            name={locked ? 'LockSimple' : 'LockSimpleOpen'}
            size={18}
            color={locked ? colors.error : colors.text.secondary}
          />
          {locked ? t('Unlock') : t('Lock')}
        </button>
      </div>
    </div>
  );
}
