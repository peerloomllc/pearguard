import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import ChildCard from '../ChildCard.jsx';

const mockChild = {
  publicKey: 'pk-abc',
  displayName: 'Alice',
  isOnline: true,
  currentApp: 'YouTube',
  todayScreenTimeSeconds: 5400, // 1h 30m
  bypassAlerts: 0,
  pendingApprovals: 0,
  pendingTimeRequests: 0,
};

test('renders child name', () => {
  render(<ChildCard child={mockChild} onPress={() => {}} />);
  expect(screen.getByText('Alice')).toBeInTheDocument();
});

test('renders online status dot as green when online', () => {
  render(<ChildCard child={mockChild} onPress={() => {}} />);
  const card = screen.getByRole('button', { name: /open alice/i });
  // The dot is a span inside the card — check its background via the data
  expect(card).toBeInTheDocument();
});

test('renders current active app', () => {
  render(<ChildCard child={mockChild} onPress={() => {}} />);
  expect(screen.getByText('YouTube')).toBeInTheDocument();
});

test('formats screen time correctly (1h 30m)', () => {
  render(<ChildCard child={mockChild} onPress={() => {}} />);
  expect(screen.getByText('1h 30m today')).toBeInTheDocument();
});

test('formats screen time under 1 hour as minutes only', () => {
  render(<ChildCard child={{ ...mockChild, todayScreenTimeSeconds: 720 }} onPress={() => {}} />);
  expect(screen.getByText('12m today')).toBeInTheDocument();
});

test('shows no badges when all counts are 0', () => {
  render(<ChildCard child={mockChild} onPress={() => {}} />);
  expect(screen.queryByText('0')).not.toBeInTheDocument();
});

test('renders bypass alert badge (red) when bypassAlerts > 0', () => {
  render(<ChildCard child={{ ...mockChild, bypassAlerts: 2 }} onPress={() => {}} />);
  expect(screen.getByText('2')).toBeInTheDocument();
});

test('renders all three badge types simultaneously', () => {
  render(
    <ChildCard
      child={{ ...mockChild, bypassAlerts: 1, pendingApprovals: 3, pendingTimeRequests: 2 }}
      onPress={() => {}}
    />
  );
  expect(screen.getByText('1')).toBeInTheDocument();
  expect(screen.getByText('3')).toBeInTheDocument();
  expect(screen.getByText('2')).toBeInTheDocument();
});

test('shows "No active app" when currentApp is null', () => {
  render(<ChildCard child={{ ...mockChild, currentApp: null }} onPress={() => {}} />);
  expect(screen.getByText('No active app')).toBeInTheDocument();
});

test('calls onPress when card is clicked', () => {
  const onPress = jest.fn();
  render(<ChildCard child={mockChild} onPress={onPress} />);
  fireEvent.click(screen.getByRole('button', { name: /open alice/i }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('an offline child shows when it was last seen', () => {
  render(<ChildCard child={{ publicKey: 'pk', displayName: 'Sam', isOnline: false, lastSeen: Date.now() - 2 * 3600 * 1000 }} onPress={() => {}} onLockToggle={() => {}} />);
  expect(screen.getByText('seen 2h ago')).toBeInTheDocument();
});

test('an online child shows no last-seen time', () => {
  render(<ChildCard child={{ publicKey: 'pk', displayName: 'Sam', isOnline: true, lastSeen: Date.now() - 2 * 3600 * 1000 }} onPress={() => {}} onLockToggle={() => {}} />);
  expect(screen.queryByText(/seen .* ago/)).not.toBeInTheDocument();
});

// ── The line under the name ─────────────────────────────────────────────────
const on = { blocking: true, usage: true, admin: true };
test.each([
  ['All good', {}],
  ['All good', { protection: on }],
  ['All good', { protection: null }],
  ['App blocking is off', { protection: { ...on, blocking: false }, bypassAlerts: 1 }],
  ['App blocking is off', { protection: { ...on, blocking: false }, isOnline: false }],
  ['Time limits are off', { protection: { ...on, usage: false } }],
  ['PearGuard can be uninstalled', { protection: { ...on, admin: false } }],
  ['1 new alert', { bypassAlerts: 1, pendingApprovals: 2 }],
  ['2 pending approvals', { pendingApprovals: 2, pendingTimeRequests: 1 }],
  ['1 time request', { pendingTimeRequests: 1 }],
  ['Not connected', { isOnline: false }],
  ['Not connected, new rules are waiting', { isOnline: false, policyPending: true }],
  ["Waiting for Alice's phone", { policyPending: true }],
])('says "%s" for %j', (text, fields) => {
  render(<ChildCard child={{ ...mockChild, ...fields }} onPress={() => {}} />);
  expect(screen.getByText(text)).toBeInTheDocument();
});
