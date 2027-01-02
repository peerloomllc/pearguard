import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import AdvancedTab from '../AdvancedTab.jsx';

const CHILD = { publicKey: 'child-pk', displayName: 'Sam' };
const TWO_PARENTS = {
  myPublicKey: 'mom-pk',
  synced: true,
  parents: [
    { publicKey: 'mom-pk', displayName: 'Mom', pairedAt: 1700000000000, isOnline: true, removalPending: false },
    { publicKey: 'dad-pk', displayName: 'Dad', pairedAt: 1700086400000, isOnline: false, removalPending: false },
  ],
};

function setupMock({ listParents = TWO_PARENTS, removeResult = { ok: true, pending: true } } = {}) {
  window.callBare = jest.fn((method) => {
    if (method === 'rules:archives') return Promise.resolve({ archives: [] });
    if (method === 'child:listParents') return Promise.resolve(listParents);
    if (method === 'parent:remove') return Promise.resolve(removeResult);
    return Promise.resolve({ ok: true });
  });
  window.onBareEvent = jest.fn().mockReturnValue(() => {});
}

test('hides Parents section when child has not synced a parent list', async () => {
  setupMock({ listParents: { myPublicKey: 'mom-pk', synced: false, parents: [] } });
  render(<AdvancedTab child={CHILD} />);
  await waitFor(() => expect(window.callBare).toHaveBeenCalledWith('child:listParents', { childPublicKey: 'child-pk' }));
  expect(screen.queryByText('Parents')).not.toBeInTheDocument();
});

test('lists co-parents, confirms removal and calls parent:remove', async () => {
  setupMock();
  render(<AdvancedTab child={CHILD} />);

  await waitFor(() => {
    expect(screen.getByText('Mom (You)')).toBeInTheDocument();
    expect(screen.getByText('Dad')).toBeInTheDocument();
  });

  // Only Dad has a Remove button (not self).
  const removeButtons = screen.getAllByRole('button', { name: 'Remove' });
  expect(removeButtons).toHaveLength(1);

  fireEvent.click(removeButtons[0]);
  expect(screen.getByText('Remove Dad?')).toBeInTheDocument();

  // Confirm inside modal (second Remove button is in modal footer).
  const modalButtons = screen.getAllByRole('button', { name: 'Remove' });
  fireEvent.click(modalButtons[modalButtons.length - 1]);

  await waitFor(() => {
    expect(window.callBare).toHaveBeenCalledWith('parent:remove', {
      childPublicKey: 'child-pk',
      targetParentKey: 'dad-pk',
    });
  });
});

test('disables Remove button while removal is pending', async () => {
  setupMock({
    listParents: {
      ...TWO_PARENTS,
      parents: [
        TWO_PARENTS.parents[0],
        { ...TWO_PARENTS.parents[1], removalPending: true },
      ],
    },
  });
  render(<AdvancedTab child={CHILD} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pending...' })).toBeDisabled());
});
