import { expect, test, type Locator } from './support/test';
import {
  chooseAccount,
  openDemoActivity,
  openLaunch,
  openPage,
  scenario,
  templateCard,
} from './support/demo';

test.beforeEach(async ({ page }) => {
  await openDemoActivity(page);
});

test('closing the launch dialog and cancelling connection create no runs', async ({
  page,
}) => {
  const dialog = await openLaunch(page);
  await expect(dialog.getByLabel('Version')).toHaveValue('0.1.0');
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await openPage(page, 'runs');
  await expect(page.getByText(/9001/)).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await page.getByRole('button', { name: 'Konto hinzufügen' }).click();
  await expect(
    page.getByRole('radio', { name: /^Mit GitHub anmelden/ }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a target cut off in its closed select shows whole in the tooltip', async ({
  page,
}) => {
  const dialog = await openLaunch(page);
  for (const [name, title] of [
    ['Repository', 'demo-dev/launch-kit-demo · demo-dev'],
    ['Branch oder Tag', 'main'],
  ] as const) {
    const select = dialog.getByRole('combobox', { name });
    await expect(select.locator('..')).toHaveAttribute('title', title);
    // On the wrapper only: assistive tech hears the value once.
    await expect(select).toHaveAccessibleDescription('');
  }
  await dialog
    .getByRole('combobox', { name: 'Branch oder Tag' })
    .selectOption('develop');
  await expect(dialog.getByTitle('develop', { exact: true })).toBeVisible();
});

test('double-click accepts exactly one simulated run and cannot submit twice', async ({
  page,
}) => {
  const dialog = await openLaunch(page);
  await dialog.getByRole('button', { name: 'Start simulieren' }).dblclick();
  await expect(
    dialog.getByText('Simulierter Start angenommen', { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Start simulieren' }),
  ).toBeDisabled();
  await expect(dialog.getByText(/Demo-Run #9001/)).toBeVisible();
  await expect(page.getByText(/9002/)).toHaveCount(0);
});

test('offline and forbidden scenarios disable starts while showing cached activity', async ({
  page,
}) => {
  for (const value of ['offline', 'forbidden']) {
    await scenario(page, value);
    const dialog = await openLaunch(page);
    await expect(
      dialog.getByRole('button', { name: 'Start simulieren' }),
    ).toBeDisabled();
    await dialog
      .getByRole('button', { name: 'Abbrechen', exact: true })
      .click();
    await openPage(page, 'runs');
    // The cached runs stay listed; a row's accessible name leads with its
    // repository, owner included.
    await expect(
      page
        .getByRole('button', { name: /^demo-dev\/launch-kit-demo · / })
        .first(),
    ).toBeVisible();
  }
});

test('required fields and the offline warning reach assistive technology', async ({
  page,
}) => {
  await scenario(page, 'offline');
  const dialog = await openLaunch(page);
  await expect(
    dialog.getByRole('combobox', { name: 'Branch oder Tag' }),
  ).toHaveAttribute('aria-required', 'true');
  await expect(
    dialog.getByRole('combobox', { name: 'Repository' }),
  ).not.toHaveAttribute('aria-required');
  await expect(
    dialog
      .getByRole('status')
      .filter({ hasText: 'Starts sind deaktiviert; der letzte Stand' }),
  ).toBeVisible();
});

test('unknown response remains quarantined when the form is reopened', async ({
  page,
}) => {
  await scenario(page, 'uncertain');
  let dialog = await openLaunch(page);
  await dialog.getByRole('button', { name: 'Start simulieren' }).click();
  await expect(
    dialog.getByText('Startstatus ungeklärt', { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Start simulieren' }),
  ).toBeDisabled();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await page
    .getByRole('button', { name: 'Workflow starten …', exact: true })
    .click();
  dialog = page.getByRole('dialog', { name: 'Workflow starten' });
  await expect(
    dialog.getByRole('button', { name: 'Start simulieren' }),
  ).toBeDisabled();
  await expect(
    dialog.getByText('Startstatus ungeklärt', { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole('button', { name: 'Status prüfen', exact: true })
    .click();
  await expect(
    dialog.getByText(
      /Status geprüft\. GitHub hat den Start weiterhin nicht bestätigt/,
    ),
  ).toBeVisible();
});

test('a late start response cannot overwrite a newly chosen repository form', async ({
  page,
}) => {
  let dialog = await openLaunch(page);
  await dialog.getByRole('button', { name: 'Start simulieren' }).click();
  await dialog.getByRole('button', { name: 'Dialog schließen' }).click();
  await chooseAccount(page, 'team-demo');
  await page
    .getByRole('button', { name: 'Workflow starten …', exact: true })
    .click();
  dialog = page.getByRole('dialog', { name: 'Workflow starten' });
  await expect(dialog.getByLabel('Repository')).toHaveValue('demo-team-tools');
  await expect(dialog.getByLabel('Attempts')).toHaveValue('3');
  await expect(dialog.getByLabel('Version')).toHaveCount(0);
  await expect(
    dialog.getByText('Simulierter Start angenommen', { exact: true }),
  ).toHaveCount(0);
});

test('an offline status check never claims a successful refresh of an uncertain start', async ({
  page,
}) => {
  await scenario(page, 'uncertain');
  let dialog = await openLaunch(page);
  await dialog.getByRole('button', { name: 'Start simulieren' }).click();
  await expect(
    dialog.getByText('Startstatus ungeklärt', { exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await scenario(page, 'offline');
  const card = templateCard(page, 'Windows build');
  await card
    .getByRole('button', {
      name: 'launch-kit-demo · Windows build starten…',
      exact: true,
    })
    .click();
  dialog = page.getByRole('dialog', { name: 'Workflow starten' });
  await dialog
    .getByRole('button', { name: 'Status prüfen', exact: true })
    .click();
  await expect(
    dialog.getByText(
      'Status konnte nicht geprüft werden. Prüfe deine Verbindung und versuche es erneut. Starts bleiben gesperrt.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      /Status geprüft\. GitHub hat den Start weiterhin nicht bestätigt/,
    ),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole('button', { name: 'Start simulieren' }),
  ).toBeDisabled();
});

test('the start dialog shows its fields without describing them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 760 });
  const dialog = await openLaunch(page);
  const inputs = dialog.getByRole('group', { name: 'Eingaben', exact: true });
  await expect(inputs.getByRole('combobox')).toHaveAccessibleName(
    'Build target',
  );
  await expect(inputs.getByRole('textbox')).toHaveAccessibleName('Version');
  await expect(inputs.getByRole('checkbox')).toHaveAccessibleName('Dry run');
  // The visible text only; the closed favorite section is left out.
  expect(await dialog.innerText()).not.toMatch(
    /Eingabe|Auswahl|\bText\b|Ja\/Nein|\.github/i,
  );
  // The workflow file is the tooltip of the select and its description.
  const workflow = dialog.getByRole('combobox', { name: 'Workflow' });
  await expect(workflow).toHaveAccessibleDescription(
    '.github/workflows/desktop.yml',
  );
  await expect(workflow).toHaveAttribute(
    'title',
    '.github/workflows/desktop.yml',
  );
  // One line for a yes/no input, and everything in view without scrolling.
  const row = inputs.locator('.boolean-field');
  expect((await row.boundingBox())!.height).toBe(34);
  await expect(dialog.getByText('Als Favorit speichern')).toBeVisible();
  const scroll = await dialog
    .locator('.modal-body')
    .evaluate((body) => body.scrollHeight - body.clientHeight);
  expect(scroll).toBeLessThanOrEqual(0);
});

test('a select looks like a text field and opens from its icon', async ({
  page,
}) => {
  const box = (field: Locator) =>
    field.evaluate((node) => {
      const { left, width, height } = node.getBoundingClientRect();
      const { paddingLeft, borderTopColor, fontWeight, backgroundColor } =
        getComputedStyle(node);
      return {
        ...{ left, width, height, paddingLeft },
        ...{ borderTopColor, fontWeight, backgroundColor },
      };
    });
  /** Where the select's icon sits, and what a click on it reaches. */
  const icon = (select: Locator) =>
    select.evaluate((node) => {
      const field = node.getBoundingClientRect();
      const { left, right, top, bottom } = node
        .parentElement!.querySelector('svg')!
        .getBoundingClientRect();
      const [x, y] = [(left + right) / 2, (top + bottom) / 2];
      return {
        fromRight: field.right - right,
        offCentre: Math.abs(y - (field.top + field.bottom) / 2),
        textEnds:
          field.right - parseFloat(getComputedStyle(node).paddingRight) <= left,
        reachesSelect: document.elementFromPoint(x, y) === node,
      };
    });
  const drawn = {
    fromRight: 10,
    offCentre: 0,
    textEnds: true,
    reachesSelect: true,
  };
  const dialog = await openLaunch(page);
  const text = await box(dialog.getByLabel('Version'));
  const selects = await dialog.getByRole('combobox').all();
  expect(selects).toHaveLength(4);
  for (const select of selects) {
    await expect(select).toHaveCSS('appearance', 'none');
    expect(await box(select)).toEqual(text);
    expect(await icon(select)).toEqual(drawn);
  }
  // By keyboard, and by a click on the icon.
  const ref = dialog.getByLabel('Branch oder Tag');
  await ref.focus();
  await page.keyboard.press('ArrowDown');
  await expect(ref).toHaveValue('develop');
  const target = dialog.getByLabel('Build target');
  const { x, y, width, height } = (await target.boundingBox())!;
  await page.mouse.click(x + width - 17, y + height / 2);
  await expect(target).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(target).toHaveValue('linux-x64');
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();

  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const scenarios = page.getByLabel('Demo-Szenario');
  await expect(scenarios).toHaveCSS('appearance', 'none');
  expect((await box(scenarios)).height).toBe(text.height);
  expect(await icon(scenarios)).toEqual(drawn);
});
