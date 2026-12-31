import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import AvatarPicker from '../AvatarPicker.jsx';
import { PRESET_IDS } from '../presetAvatars.js';

test('shows every picture and saves the picked one', () => {
  const onSave = jest.fn();
  render(<AvatarPicker currentAvatar={null} name="Ida" onSave={onSave} onCancel={() => {}} />);
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  for (const id of PRESET_IDS) expect(screen.getByRole('button', { name: id })).toHaveAttribute('aria-pressed', 'false');

  fireEvent.click(screen.getByRole('button', { name: PRESET_IDS[2] }));
  expect(screen.getByRole('button', { name: PRESET_IDS[2] })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).toHaveBeenCalledWith({ type: 'preset', id: PRESET_IDS[2] });
});
