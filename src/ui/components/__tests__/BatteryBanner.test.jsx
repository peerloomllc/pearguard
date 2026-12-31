import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import BatteryBanner from '../BatteryBanner.jsx';

const BATTERY = 'Battery saver may stop monitoring';
const AUTO_START = 'PearGuard did not start by itself';

async function show({ whitelisted = true, heldBack = false, maker = 'Google' }) {
  window.callBare = jest.fn((method) => Promise.resolve(
    method === 'battery:status' ? { whitelisted } : method === 'autostart:status' ? { heldBack, maker } : { ok: true }
  ));
  await act(async () => { render(<BatteryBanner />); });
}

test('no hint when the phone starts PearGuard', async () => {
  await show({});
  expect(screen.queryByText(BATTERY)).toBeNull();
  expect(screen.queryByText(AUTO_START)).toBeNull();
});

test('only one hint at a time, the battery first', async () => {
  await show({ whitelisted: false, heldBack: true });
  expect(screen.getByText(BATTERY)).toBeTruthy();
  expect(screen.queryByText(AUTO_START)).toBeNull();
  fireEvent.click(screen.getByLabelText('Dismiss'));
  expect(screen.queryByText(BATTERY)).toBeNull();
  expect(screen.getByText(AUTO_START)).toBeTruthy();
});

test('dismissing the hint hides it until the phone keeps PearGuard off again', async () => {
  await show({ heldBack: true });
  fireEvent.click(screen.getByLabelText('Dismiss'));
  expect(screen.queryByText(AUTO_START)).toBeNull();
  expect(window.callBare).toHaveBeenCalledWith('autostart:hide');
});

test.each([
  ['TCL', /first turn off "Automatically manage"/],
  ['samsung', /Samsung: Settings > Battery/],
  ['Fairphone', /Look for "Autostart"/],
])('the help names the setting of the maker (%s)', async (maker, text) => {
  await show({ heldBack: true, maker });
  fireEvent.click(screen.getByText('Fix'));
  expect(screen.getByText(text)).toBeTruthy();
  fireEvent.click(screen.getByText('Open settings'));
  expect(window.callBare).toHaveBeenCalledWith('autostart:open');
  expect(screen.queryByText(AUTO_START)).toBeNull();
});
