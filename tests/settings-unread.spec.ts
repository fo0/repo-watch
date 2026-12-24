import { expect, test } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import { installTauriMock } from './support/tauriMock';

test('the App tab shows no refresh interval and no log level before both were read', async ({
  page,
}) => {
  const mock = await installTauriMock<
    { fixture: typeof fixture },
    { hold: boolean }
  >(
    page,
    ({ fixture }, state) =>
      async (cmd) => {
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot')
          return { ...structuredClone(fixture), mode: 'live' };
        if (cmd === 'autostart_status')
          return { status: 'disabled', registered: false };
        if (cmd !== 'refresh_interval' && cmd !== 'log_level') return null;
        while (state.hold) await new Promise((done) => setTimeout(done, 20));
        return cmd === 'log_level' ? 'debug' : 300;
      },
    { arg: { fixture }, state: { hold: true } },
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Einstellungen' });
  await dialog.getByRole('tab', { name: 'App' }).click();
  const slider = dialog.getByRole('slider', { name: 'Aktualisierung' });
  const custom = dialog.getByRole('spinbutton', { name: 'Eigener Wert' });
  const levels = dialog.getByRole('radiogroup', { name: 'Protokoll' });
  const level = (name: string) =>
    levels.getByRole('radio', { name, exact: true });
  // Neither the defaults nor anything to change while the shell reads.
  for (const control of [slider, custom, level('Info'), level('Debug')])
    await expect(control).toBeDisabled();
  await expect(slider).not.toHaveAttribute('aria-valuetext');
  await expect(custom).toHaveValue('');
  await expect(level('Info')).not.toBeChecked();
  await expect(level('Debug')).not.toBeChecked();

  await mock.configure({ hold: false });
  await expect(slider).toHaveAttribute('aria-valuetext', '5 min');
  await expect(custom).toHaveValue('300');
  await expect(level('Debug')).toBeChecked();
  for (const control of [slider, custom, level('Info'), level('Debug')])
    await expect(control).toBeEnabled();
});
