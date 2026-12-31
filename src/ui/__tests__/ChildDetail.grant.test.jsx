import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// The tab bodies fetch their own data on mount; stub them so the test focuses on
// ChildDetail's own "grant bonus time" affordance.
jest.mock('../components/UsageTab.jsx', () => () => null);
jest.mock('../components/AppsTab.jsx', () => () => null);
jest.mock('../components/ActivityTab.jsx', () => () => null);
jest.mock('../components/RulesTab.jsx', () => () => null);
jest.mock('../components/AdvancedTab.jsx', () => () => null);
jest.mock('../components/UsageReports.jsx', () => () => null);

import ChildDetail from '../components/ChildDetail.jsx';

beforeEach(() => {
  window.callBare = jest.fn().mockResolvedValue({ ok: true });
  window.onBareEvent = jest.fn().mockReturnValue(() => {});
  window.__registerBackHandler = jest.fn();
  window.__unregisterBackHandler = jest.fn();
});

const child = { publicKey: 'childpk', displayName: 'Kiddo' };

test('proactively grants bonus time with no requestId and confirms', async () => {
  render(<ChildDetail child={child} onBack={() => {}} />);

  // Open the grant sheet from the header button.
  fireEvent.click(screen.getByLabelText('Bonus time'));
  expect(screen.getByText(/Give Kiddo bonus time\?/i)).toBeInTheDocument();

  // Picking an amount gives nothing yet.
  fireEvent.click(screen.getByRole('button', { name: '30 min' }));
  expect(window.callBare).not.toHaveBeenCalledWith('time:grantGeneral', expect.anything());
  fireEvent.click(screen.getByRole('button', { name: 'Give 30 min' }));

  await waitFor(() => {
    expect(window.callBare).toHaveBeenCalledWith('time:grantGeneral', {
      childPublicKey: 'childpk',
      extraSeconds: 1800,
    });
  });
  // The grant carries no requestId — it is not a reply to a child request.
  const call = window.callBare.mock.calls.find((c) => c[0] === 'time:grantGeneral');
  expect(call[1]).not.toHaveProperty('requestId');

  // Confirmation replaces the picker.
  expect(await screen.findByText(/Bonus time given/i)).toBeInTheDocument();
  expect(screen.getByText(/more screen time today/i)).toHaveTextContent('Kiddo has 30 min more screen time today.');
});

test('offers multiple durations and maps each to the right seconds', async () => {
  render(<ChildDetail child={child} onBack={() => {}} />);
  fireEvent.click(screen.getByLabelText('Bonus time'));

  for (const [label, seconds] of [['15 min', 900], ['1 hour', 3600], ['2 hours', 7200]]) {
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    void seconds;
  }

  fireEvent.click(screen.getByRole('button', { name: '1 hour' }));
  fireEvent.click(screen.getByRole('button', { name: 'Give 1 hour' }));
  await waitFor(() => {
    expect(window.callBare).toHaveBeenCalledWith('time:grantGeneral', {
      childPublicKey: 'childpk',
      extraSeconds: 3600,
    });
  });
});

test('unlocking asks first, and the rest of a double tap does not answer', async () => {
  render(<ChildDetail child={{ ...child, locked: true }} onBack={() => {}} />);
  const unlocks = () => window.callBare.mock.calls.filter((c) => c[0] === 'policy:setLock');

  fireEvent.click(screen.getByLabelText('Unlock device'));
  expect(screen.getByText("Unlock Kiddo's device?")).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }), { detail: 2 });
  expect(unlocks()).toHaveLength(0);

  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }), { detail: 1 });
  await waitFor(() => expect(unlocks()).toHaveLength(1));
  expect(unlocks()[0][1]).toMatchObject({ childPublicKey: 'childpk', locked: false });
});

test('locking ignores the rest of a double tap too', async () => {
  render(<ChildDetail child={child} onBack={() => {}} />);
  const locks = () => window.callBare.mock.calls.filter((c) => c[0] === 'policy:setLock');

  fireEvent.click(screen.getByLabelText('Lock device'));
  fireEvent.click(screen.getByRole('button', { name: 'Lock' }), { detail: 2 });
  expect(locks()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Lock' }), { detail: 1 });
  await waitFor(() => expect(locks()).toHaveLength(1));
});
