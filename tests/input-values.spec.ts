import { expect, test, type Page } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import { openPage, templateCard } from './support/demo';
import { installTauriMock, readCalls } from './support/tauriMock';

/** Opens the favorite „Windows build“, whose workflow declares `inputs`, with `stored` values. */
async function openFavorite(
  page: Page,
  inputs: object[],
  stored: Record<string, string | number>,
) {
  await installTauriMock<
    { fixture: typeof fixture; inputs: object[]; stored: object },
    object
  >(
    page,
    ({ fixture, inputs, stored }) => {
      const snapshot = {
        ...structuredClone(fixture),
        mode: 'live',
        stale: false,
        connectivity: 'online',
        message: undefined,
        workflows: fixture.workflows.map((workflow) => ({
          ...workflow,
          inputs: inputs.map((input) => ({ required: false, ...input })),
        })),
        pins: fixture.pins.map((pin) => ({ ...pin, inputs: stored })),
      };
      return (cmd) => {
        if (cmd === 'snapshot' || cmd === 'refresh_snapshot') return snapshot;
        if (cmd === 'dispatch_workflow')
          return { state: 'accepted', runId: 9001, message: 'Mock-Run #9001.' };
        return null;
      };
    },
    { arg: { fixture, inputs, stored }, state: {} },
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await page.goto('/');
  await openPage(page, 'favorites');
  await templateCard(page, 'Windows build').locator('.pin-open').click();
  return page.getByRole('dialog', { name: 'Workflow starten' });
}

test('a half-typed number blocks the start and marks its field', async ({
  page,
}) => {
  const retries = { name: 'retries', label: 'Versuche', type: 'number' };
  const dialog = await openFavorite(page, [{ ...retries, options: [] }], {
    retries: '',
  });
  const start = dialog.getByRole('button', { name: 'Workflow starten' });
  const field = dialog.getByRole('spinbutton', { name: 'Versuche' });
  await expect(start).toBeEnabled();
  await field.pressSequentially('1e');
  await expect(start).toBeDisabled();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(
    'Versuche muss eine Zahl sein.',
  );
  // What was typed so far stays: finishing the number completes it.
  await field.pressSequentially('2');
  await expect(field).toHaveValue('100');
  await start.click();
  await expect
    .poll(() => readCalls(page, 'dispatch_workflow'))
    .toMatchObject([{ args: { request: { inputs: { retries: 100 } } } }]);
});

test('an input with a default cannot be started empty', async ({ page }) => {
  const dialog = await openFavorite(
    page,
    [
      {
        name: 'channel',
        label: 'Kanal',
        type: 'choice',
        options: ['beta', 'stable'],
        default: 'beta',
      },
      {
        name: 'retries',
        label: 'Versuche',
        type: 'number',
        options: [],
        default: 3,
      },
    ],
    { channel: 'beta', retries: 3 },
  );
  const start = dialog.getByRole('button', { name: 'Workflow starten' });
  // GitHub would fill the default, so „Nicht gesetzt“ is no choice here.
  await expect(
    dialog.getByRole('combobox', { name: 'Kanal' }).locator('option'),
  ).toHaveText(['beta', 'stable']);
  const field = dialog.getByRole('spinbutton', { name: 'Versuche' });
  await field.fill('');
  await expect(start).toBeDisabled();
  await expect(field).toHaveAccessibleDescription(
    'Versuche darf nicht leer sein.',
  );
  await field.fill('4');
  await expect(start).toBeEnabled();
});

test('a favorite shows the default of an input its workflow gained since', async ({
  page,
}) => {
  const publish = { name: 'publish', label: 'Veröffentlichen', options: [] };
  const dialog = await openFavorite(
    page,
    [{ ...publish, type: 'boolean', default: true }],
    {},
  );
  await expect(
    dialog.getByRole('checkbox', { name: 'Veröffentlichen' }),
  ).toBeChecked();
  await dialog.getByRole('button', { name: 'Workflow starten' }).click();
  await expect
    .poll(() => readCalls(page, 'dispatch_workflow'))
    .toMatchObject([{ args: { request: { inputs: { publish: true } } } }]);
});
