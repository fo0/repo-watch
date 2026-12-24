import { expect, test, type Page } from './support/test';
import fixture from '../fixtures/demo.json' with { type: 'json' };
import { openPage, templateCard } from './support/demo';
import { installTauriMock, pushSnapshot, readCalls } from './support/tauriMock';

/** Opens a native panel whose workflows declare `inputs` and whose favorite has `stored` values. */
async function openPanel(
  page: Page,
  inputs: object[],
  stored: Record<string, string | number>,
) {
  /** `inputs` in the state replaces what the workflow declares. */
  const mock = await installTauriMock<
    { fixture: typeof fixture; inputs: object[]; stored: object },
    { inputs: object[] | null }
  >(
    page,
    ({ fixture, inputs, stored }, state) => {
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
        // Without the favorite's own open run its round button starts.
        runs: fixture.runs.filter((run) => run.id !== 8401),
      };
      return (cmd) => {
        if (['snapshot', 'refresh_snapshot', 'save_pin'].includes(cmd))
          return {
            ...snapshot,
            workflows: snapshot.workflows.map((workflow) => ({
              ...workflow,
              inputs: state.inputs ?? workflow.inputs,
            })),
          };
        if (cmd === 'dispatch_workflow')
          return { state: 'accepted', runId: 9001, message: 'Mock-Run #9001.' };
        return null;
      };
    },
    { arg: { fixture, inputs, stored }, state: { inputs: null } },
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      'repowatch.activeAccount.v1',
      JSON.stringify('demo-personal'),
    ),
  );
  await page.goto('/');
  return mock;
}

/**
 * Opens the favorite „Windows build“, whose workflow declares `inputs`, with `stored` values:
 * by its name, or with the direct start that hands an incomplete one to the dialog.
 */
async function openFavorite(
  page: Page,
  inputs: object[],
  stored: Record<string, string | number>,
  opener = '.pin-open',
) {
  const mock = await openPanel(page, inputs, stored);
  await openPage(page, 'favorites');
  await templateCard(page, 'Windows build').locator(opener).click();
  const dialog = page.getByRole('dialog', { name: 'Workflow starten' });
  return Object.assign(dialog, { mock });
}

/** `--fail` in the dark theme. */
const FAIL = 'rgb(248, 113, 113)';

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
  // Focused, its ring covers the border and stays red.
  await expect(field).toBeFocused();
  await expect(field).toHaveCSS('outline-color', FAIL);
  await expect(field).toHaveAccessibleDescription(
    'Versuche muss eine Zahl sein.',
  );
  // What was typed so far stays: finishing the number completes it.
  await field.pressSequentially('2');
  await expect(field).toHaveValue('1e2');
  await start.click();
  await expect
    .poll(() => readCalls(page, 'dispatch_workflow'))
    .toMatchObject([{ args: { request: { inputs: { retries: 100 } } } }]);
});

test('a number is sent as typed key by key', async ({ page }) => {
  const input = { type: 'number', options: [] };
  const dialog = await openFavorite(
    page,
    [
      { ...input, name: 'offset', label: 'Versatz' },
      { ...input, name: 'factor', label: 'Faktor', default: 3 },
    ],
    { offset: '', factor: 2 },
  );
  const offset = dialog.getByRole('spinbutton', { name: 'Versatz' });
  const factor = dialog.getByRole('spinbutton', { name: 'Faktor' });
  await offset.pressSequentially('-0.5');
  await expect(factor).toHaveValue('2');
  await factor.press('ControlOrMeta+a');
  await factor.pressSequentially('1.05');
  await factor.press('Backspace');
  await factor.pressSequentially('6');
  await expect(offset).toHaveValue('-0.5');
  await expect(factor).toHaveValue('1.06');
  await dialog.getByRole('button', { name: 'Workflow starten' }).click();
  await expect
    .poll(() => readCalls(page, 'dispatch_workflow'))
    .toMatchObject([
      { args: { request: { inputs: { offset: -0.5, factor: 1.06 } } } },
    ]);
});

test('a number too long to be sent exactly shows what is sent', async ({
  page,
}) => {
  const dialog = await openFavorite(
    page,
    [{ name: 'id', label: 'Kennung', type: 'number', options: [] }],
    { id: '' },
  );
  const field = dialog.getByRole('spinbutton', { name: 'Kennung' });
  await field.pressSequentially('9007199254740991');
  await expect(field).toHaveValue('9007199254740991');
  // Also when it is typed once more: what is sent stays the same then.
  for (let again = 0; again < 2; again++) {
    await field.fill('9007199254740993');
    await expect(field).toHaveValue('9007199254740992');
  }
  await field.fill('12');
  await expect(field).toHaveValue('12');
});

test('another workflow shows its own number, not a half-typed one', async ({
  page,
}) => {
  const retries = { name: 'retries', label: 'Versuche', type: 'number' };
  const dialog = await openFavorite(page, [{ ...retries, options: [] }], {
    retries: '',
  });
  const field = dialog.getByRole('spinbutton', { name: 'Versuche' });
  await field.pressSequentially('1e');
  await dialog
    .getByRole('combobox', { name: 'Repository' })
    .selectOption('demo-personal-site');
  // A field that still held `1e` would now read `1e2`.
  await field.pressSequentially('2');
  await expect(field).toHaveValue('2');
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

test('a favorite with an input its workflow dropped starts and saves again', async ({
  page,
}) => {
  const version = { name: 'version', label: 'Version', type: 'string' };
  const dialog = await openFavorite(
    page,
    [{ ...version, options: [] }],
    { version: '1', target: 'old', flavor: 'x' },
    '.pin-start',
  );
  await expect(
    dialog.getByText('Nicht mehr im Workflow: target, flavor', { exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Favorit aktualisieren' }).click();
  await expect
    .poll(() => readCalls(page, 'save_pin'))
    .toMatchObject([{ args: { pin: { inputs: { version: '1' } } } }]);
  await dialog.getByRole('button', { name: 'Workflow starten' }).click();
  await expect
    .poll(async () =>
      (await readCalls(page, 'dispatch_workflow')).map(
        ({ args }) => (args as { request: { inputs: object } }).request.inputs,
      ),
    )
    .toEqual([{ version: '1' }]);
});

test('an input the workflow drops while the dialog is open is named', async ({
  page,
}) => {
  const version = { name: 'version', label: 'Version', type: 'string' };
  const target = { name: 'target', label: 'Ziel', type: 'string' };
  const dialog = await openFavorite(
    page,
    [version, target].map((input) => ({ ...input, options: [] })),
    { version: '1', target: '' },
  );
  await dialog.getByRole('textbox', { name: 'Ziel' }).fill('production');
  await dialog.mock.configure({ inputs: [{ ...version, options: [] }] });
  await pushSnapshot(page);
  await expect(dialog.getByRole('textbox', { name: 'Ziel' })).toHaveCount(0);
  await expect(
    dialog.getByText('Nicht mehr im Workflow: target', { exact: true }),
  ).toBeVisible();
});

test('a stored option the workflow dropped leaves its field to choose again', async ({
  page,
}) => {
  const channel = { name: 'channel', label: 'Kanal', type: 'choice' };
  const dialog = await openFavorite(
    page,
    [{ ...channel, required: true, options: ['stable'] }],
    { channel: 'beta' },
  );
  const field = dialog.getByRole('combobox', { name: 'Kanal' });
  await expect(field).toHaveValue('');
  await expect(field).toHaveAccessibleDescription(
    'Kanal: Wähle einen verfügbaren Wert.',
  );
  await field.selectOption('stable');
  await expect(
    dialog.getByRole('button', { name: 'Workflow starten' }),
  ).toBeEnabled();
});

for (const [locale, group, start, hints] of [
  ['de-DE', 'Eingaben', 'Workflow starten', ['Zahl', 'Umgebung']],
  ['en-US', 'Inputs', 'Start workflow', ['Number', 'Environment']],
] as const)
  test.describe(`at 360px in ${locale}`, () => {
    test.use({ locale, viewport: { width: 360, height: 560 } });

    test('only a type its control does not show is named and long texts stay inside', async ({
      page,
    }) => {
      const long = 'an-option-with-a-name-far-longer-than-the-field-it-is-in';
      const input = { required: true, options: [long, 'short'] };
      await openPanel(
        page,
        [
          { ...input, name: 'count', label: 'Attempts', type: 'number' },
          { ...input, name: 'env', label: 'Goal', type: 'environment' },
          { ...input, name: 'pick', label: 'Flavor', type: 'choice' },
          { ...input, name: 'note', label: 'Remark', type: 'string' },
          { ...input, name: 'yes', label: long, type: 'boolean' },
        ],
        {},
      );
      await page.locator('.pin-open').first().click();
      const dialog = page.getByRole('dialog', { name: start });
      const fields = dialog.getByRole('group', { name: group, exact: true });
      await expect(fields.locator('.field > span > small')).toHaveText([
        ...hints,
      ]);
      await fields.getByRole('combobox', { name: 'Flavor' }).selectOption(long);
      const reach = await dialog.locator('.modal-body').evaluate((body) => ({
        scroll: body.scrollWidth - body.clientWidth,
        beyond: [...body.querySelectorAll('.field, .boolean-field')].filter(
          (field) =>
            [...field.querySelectorAll('*')].some(
              (part) =>
                part.getBoundingClientRect().right >
                field.getBoundingClientRect().right + 0.5,
            ),
        ).length,
      }));
      expect(reach).toEqual({ scroll: 0, beyond: 0 });
      const toggle = (await fields.locator('.switch').boundingBox())!;
      const label = (await fields.locator('strong').boundingBox())!;
      expect(toggle.width).toBe(29);
      expect(label.x + label.width).toBeLessThan(toggle.x);
    });
  });
