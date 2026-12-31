import React from 'react';
import { useTheme } from '../theme.js';
import Avatar from './Avatar.jsx';
import Icon from '../icons.js';
import Badge from './primitives/Badge.jsx';
import StatusDot from './primitives/StatusDot.jsx';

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
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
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

  let statusText = 'All good';
  let statusColor = colors.success;
  if (leavingAt) {
    const hours = Math.max(1, Math.round((leavingAt - Date.now()) / 3600000));
    statusText = `Asked to remove supervision, in ${hours}h`;
    statusColor = colors.error;
  } else if (protection.blocking === false) {
    statusText = 'App blocking is off';
    statusColor = colors.error;
  } else if (protection.usage === false) {
    statusText = 'Time limits are off';
    statusColor = colors.error;
  } else if (lockEndsAt) {
    statusText = `Locked until ${new Date(lockEndsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    statusColor = colors.error;
  } else if (bypassAlerts > 0) {
    statusText = `${bypassAlerts} new alert${bypassAlerts > 1 ? 's' : ''}`;
    statusColor = colors.error;
  } else if (pendingApprovals > 0) {
    statusText = `${pendingApprovals} pending approval${pendingApprovals > 1 ? 's' : ''}`;
    statusColor = colors.secondary;
  } else if (pendingTimeRequests > 0) {
    statusText = `${pendingTimeRequests} time request${pendingTimeRequests > 1 ? 's' : ''}`;
    statusColor = colors.primary;
  } else if (!isOnline) {
    statusText = policyPending ? 'Not connected, new rules are waiting' : 'Not connected';
    statusColor = colors.text.secondary;
  } else if (isPaused) {
    // Free-time / holiday pause — surface it so a parent sees enforcement is off.
    statusText = 'Free time (protection paused)';
    statusColor = colors.secondary;
  } else if (protection.admin === false) {
    statusText = 'PearGuard can be uninstalled';
    statusColor = colors.text.secondary;
  } else if (policyPending) {
    // The child has not confirmed the rules we hold. A parent who changes a rule
    // while the phone is off used to get no signal at all, and "All good" over a
    // change that has not landed is the worst of the options.
    statusText = `Waiting for ${displayName}'s phone`;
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
        aria-label={`Open ${displayName}`}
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
            seen {lastSeenAgo(child.lastSeen)}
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
          {currentApp || 'No active app'}
        </span>
        <span>{formatSeconds(todayScreenTimeSeconds || 0)} today</span>
      </div>
      {hasBudget && (
        <div style={{
          display: 'flex', justifyContent: 'space-between', marginTop: `${spacing.xs}px`,
          ...typography.caption,
          color: timeLeft === 0 ? colors.error : colors.text.secondary,
        }}>
          <span>Screen time left</span>
          <span style={{ fontWeight: '600', color: timeLeft === 0 ? colors.error : colors.primary }}>
            {timeLeft === 0 ? 'None left' : formatSeconds(timeLeft)}
            {screenTime.bonusSeconds > 0 ? ` (+${formatSeconds(screenTime.bonusSeconds)} granted)` : ''}
          </span>
        </div>
      )}
      </button>
      <div style={{ display: 'flex', gap: `${spacing.base}px`, padding: `0 ${spacing.base}px ${spacing.base}px` }}>
        {onGrant && (
          <button style={actionStyle} onClick={onGrant} aria-label={`Give ${displayName} bonus time`}>
            <Icon name="Clock" size={18} color={colors.text.secondary} />
            Bonus time
          </button>
        )}
        <button style={actionStyle} onClick={onLockToggle} aria-label={locked ? `Unlock ${displayName}` : `Lock ${displayName}`}>
          <Icon
            name={locked ? 'LockSimple' : 'LockSimpleOpen'}
            size={18}
            color={locked ? colors.error : colors.text.secondary}
          />
          {locked ? 'Unlock' : 'Lock'}
        </button>
      </div>
    </div>
  );
}
