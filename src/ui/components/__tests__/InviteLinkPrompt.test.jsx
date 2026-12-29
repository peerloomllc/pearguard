import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import InviteLinkPrompt, { NO_ANSWER_TIMEOUT_MS } from '../InviteLinkPrompt.jsx';

const LINK = 'pear://pearguard/join?t=abc';
let handlers;
let back;

function setup({ check, answers = {} }) {
  handlers = {};
  back = [];
  window.onBareEvent = jest.fn((event, fn) => { handlers[event] = fn; return () => { delete handlers[event]; }; });
  window.__registerBackHandler = (fn) => back.push(fn);
  window.__unregisterBackHandler = (fn) => { back = back.filter((b) => b !== fn); };
  window.callBare = jest.fn((method, args) => {
    if (method === 'invite:check') return Promise.resolve(check);
    if (method in answers) return Promise.resolve(answers[method](args));
    return Promise.resolve(null);
  });
  window.__pendingInvite = LINK;
}
const acceptCalls = () => window.callBare.mock.calls.filter(([m]) => /^accept/.test(m));
const firstParent = { ok: true, role: 'p', hostKey: 'mom', pinReason: null };
const anotherParent = { ok: true, role: 'p', hostKey: 'dad', pinReason: 'pin-required' };

afterEach(() => { jest.useRealTimers(); window.__pendingInvite = null; });

test('a link asks first and does nothing until Pair', async () => {
  setup({ check: firstParent, answers: { acceptInvite: () => ({ ok: true }) } });
  render(<InviteLinkPrompt mode="child" />);
  expect(await screen.findByText('Pair with a parent?')).toBeInTheDocument();
  expect(acceptCalls()).toEqual([]);
  fireEvent.click(screen.getByText('Pair'));
  await screen.findByText('Connecting...');
  expect(acceptCalls()).toEqual([['acceptInvite', [LINK]]]);
  act(() => handlers['peer:paired']({ publicKey: 'someone-else' }));
  expect(screen.getByText('Connecting...')).toBeInTheDocument();
  act(() => handlers['peer:paired']({ publicKey: 'mom' }));
  expect(screen.queryByText('Connecting...')).not.toBeInTheDocument();
});

test.each([
  ['Cancel', () => fireEvent.click(screen.getByText('Cancel'))],
  ['a tap outside', () => fireEvent.click(screen.getByText('Pair with a parent?').parentElement.parentElement)],
  ['Back', () => act(() => { expect(back.length).toBe(1); expect(back[0]()).toBe(true); })],
])('%s closes it and accepts nothing', async (_name, dismiss) => {
  setup({ check: firstParent });
  render(<InviteLinkPrompt mode="child" />);
  await screen.findByText('Pair with a parent?');
  dismiss();
  await waitFor(() => expect(screen.queryByText('Pair with a parent?')).not.toBeInTheDocument());
  expect(acceptCalls()).toEqual([]);
  expect(back).toEqual([]);
});

test('a link that arrives while the app is open asks too', async () => {
  setup({ check: firstParent });
  window.__pendingInvite = null;
  render(<InviteLinkPrompt mode="child" />);
  window.__pendingInvite = LINK;
  act(() => handlers['invite:link']({}));
  expect(await screen.findByText('Pair with a parent?')).toBeInTheDocument();
});

test('another parent needs a PIN, and a wrong one says how long to wait', async () => {
  const replies = [{ ok: false, reason: 'wrong-pin', lockedForMs: 0 }, { ok: false, reason: 'locked', lockedForMs: 30000 }, { ok: true }];
  setup({ check: anotherParent, answers: { acceptInvite: () => replies.shift() } });
  render(<InviteLinkPrompt mode="child" />);
  await screen.findByText('Add another parent?');
  const type = (pin) => {
    fireEvent.change(screen.getByLabelText('Parent PIN'), { target: { value: pin } });
    fireEvent.click(screen.getByText('Continue'));
  };
  type('0000');
  expect(await screen.findByText('That PIN is not right.')).toBeInTheDocument();
  type('1111');
  expect(await screen.findByText(/wait 30 seconds/i)).toBeInTheDocument();
  type('4321');
  await screen.findByText('Connecting...');
  expect(acceptCalls().pop()).toEqual(['acceptInvite', [LINK, { pin: '4321' }]]);
  act(() => handlers['peer:paired']({ publicKey: 'dad', displayName: 'Dad' }));
  expect(screen.getByText('Dad is now a parent on this device.')).toBeInTheDocument();
});

test('without a PIN set there is nothing to type', async () => {
  setup({ check: { ...anotherParent, pinReason: 'no-pin' } });
  render(<InviteLinkPrompt mode="child" />);
  expect(await screen.findByText('Ask your parent to set a PIN in PearGuard first.')).toBeInTheDocument();
  expect(screen.queryByLabelText('Parent PIN')).not.toBeInTheDocument();
});

test("a child's link on a parent's phone asks to add the child", async () => {
  setup({ check: { ok: true, role: 'c', hostKey: 'kid', pinReason: null }, answers: { acceptChildInvite: () => ({ ok: true }) } });
  render(<InviteLinkPrompt mode="parent" />);
  await screen.findByText("Add this child's device?");
  expect(acceptCalls()).toEqual([]);
  fireEvent.click(screen.getByText('Add'));
  await screen.findByText('Connecting...');
  expect(acceptCalls()).toEqual([['acceptChildInvite', [LINK]]]);
});

test.each([
  ['parent', { ok: true, role: 'p', hostKey: 'x' }, "This link is for your child's device"],
  ['child', { ok: true, role: 'c', hostKey: 'x' }, "This link is for a parent's device"],
  ['child', { ok: false }, 'This link does not work'],
])('on a %s device, a link it cannot use only says so', async (mode, check, title) => {
  setup({ check });
  render(<InviteLinkPrompt mode={mode} />);
  expect(await screen.findByText(title)).toBeInTheDocument();
  fireEvent.click(screen.getByText('OK'));
  expect(screen.queryByText(title)).not.toBeInTheDocument();
  expect(acceptCalls()).toEqual([]);
});

test('says so when the other device never answers', async () => {
  jest.useFakeTimers();
  setup({ check: firstParent, answers: { acceptInvite: () => ({ ok: true }) } });
  render(<InviteLinkPrompt mode="child" />);
  await act(async () => {});
  fireEvent.click(screen.getByText('Pair'));
  await act(async () => {});
  act(() => { jest.advanceTimersByTime(NO_ANSWER_TIMEOUT_MS); });
  expect(screen.getByText(/no answer from the other device/i)).toBeInTheDocument();
});

test.each([
  ['a first parent', firstParent, () => fireEvent.click(screen.getByText('Pair')), null],
  ['another parent', anotherParent, () => {
    fireEvent.change(screen.getByLabelText('Parent PIN'), { target: { value: '4321' } });
    fireEvent.click(screen.getByText('Continue'));
  }, 'Dad is now a parent on this device.'],
])('%s: does not get stuck when pairing finishes before the call returns', async (_name, check, agree, text) => {
  let answer;
  setup({ check, answers: { acceptInvite: () => new Promise((resolve) => { answer = resolve; }) } });
  render(<InviteLinkPrompt mode="child" />);
  await screen.findByText(check.pinReason ? 'Add another parent?' : 'Pair with a parent?');
  agree();
  act(() => handlers['peer:paired']({ publicKey: check.hostKey, displayName: 'Dad' }));
  await act(async () => { answer({ ok: true }); });
  expect(screen.queryByText('Connecting...')).not.toBeInTheDocument();
  if (text) expect(screen.getByText(text)).toBeInTheDocument();
  else expect(screen.queryByText('Pair with a parent?')).not.toBeInTheDocument();
});

test('a reconnect while the question is open does not close it', async () => {
  setup({ check: firstParent });
  render(<InviteLinkPrompt mode="child" />);
  await screen.findByText('Pair with a parent?');
  act(() => handlers['peer:paired']({ publicKey: 'mom' }));
  expect(screen.getByText('Pair with a parent?')).toBeInTheDocument();
});
