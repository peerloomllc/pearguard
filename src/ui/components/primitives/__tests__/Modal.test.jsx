import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import Modal from '../Modal.jsx';
import { useErrorPopup } from '../ErrorPopup.jsx';

let backHandlers;
beforeEach(() => {
  backHandlers = [];
  window.__registerBackHandler = (h) => backHandlers.push(h);
  window.__unregisterBackHandler = (h) => { backHandlers = backHandlers.filter((x) => x !== h); };
});

function Page() {
  const [open, setOpen] = useState(false);
  const [errorPopup, showError] = useErrorPopup();
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <Modal visible={open} onClose={() => setOpen(false)} title="Sure?" footer={<><button onClick={() => setOpen(false)}>Cancel</button><button onClick={() => showError()}>Go</button></>}>
        The text
      </Modal>
      {errorPopup}
    </>
  );
}

function open() {
  render(<Page />);
  const button = screen.getByText('Open');
  button.focus();
  fireEvent.click(button);
  return button;
}

test('is announced with its title and text, and takes the focus', () => {
  open();
  const box = screen.getByRole('dialog', { name: 'Sure?' });
  expect(box).toHaveAccessibleDescription('The text');
  expect(box).toHaveFocus();
});

test('Esc and Back close it and give the focus back', () => {
  const button = open();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(button).toHaveFocus();

  fireEvent.click(button);
  expect(backHandlers).toHaveLength(1);
  React.act(() => { expect(backHandlers[0]()).toBe(true); });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(backHandlers).toHaveLength(0);
});

test('Tab stays inside', () => {
  open();
  fireEvent.keyDown(document.activeElement, { key: 'Tab', shiftKey: true });
  expect(screen.getByText('Go')).toHaveFocus();
  fireEvent.keyDown(document.activeElement, { key: 'Tab' });
  expect(screen.getByText('Cancel')).toHaveFocus();
});

test('an error lies on top, and Esc closes only the error', () => {
  open();
  screen.getByText('Go').focus();
  fireEvent.click(screen.getByText('Go'));
  expect(screen.getByRole('alertdialog', { name: 'That did not work' })).toHaveTextContent('Please try again.');
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(screen.getByText('Go')).toHaveFocus();
});
