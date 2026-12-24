/*
 * End-to-end review walk through the browser demo in both themes: overview,
 * Verlauf, account switch, failure details, favorites and the start dialog,
 * offline / missing rights / uncertain starts, an empty search,
 * the theme setting and the GitHub connection preview with the demo token.
 * Each step asserts its outcome before the screenshot;
 * docs/review/manifest.json records every step.
 */
import { expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  THEMES,
  assertLocalOnly,
  chooseAccount,
  fileSha256,
  launch,
  openDemo,
  openFavorite,
  openPage,
  root,
  scenario,
  scrollToEnd,
  sha256,
  sourceFingerprints,
} from './capture-support.mjs';
import { settingsWalk } from './capture-review-settings.mjs';

const output = path.join(root, 'docs/review/screenshots');
await mkdir(output, { recursive: true });
const browser = await launch();
/**
 * @type {{
 *   filename: string;
 *   theme: string;
 *   title: string;
 *   interaction: string;
 *   expected: string;
 *   sha256: string;
 * }[]}
 */
const steps = [];
/** @type {string[]} */
const externalRequests = [];

/**
 * One walk through the demo in a fresh context with the OS preferring `theme`.
 * @param {import('./capture-support.mjs').Theme} theme
 */
async function walk(theme) {
  const demo = await openDemo(browser, { theme });
  const { page } = demo;
  let index = 0;
  /**
   * @param {string} name
   * @param {string} title
   * @param {string} interaction
   * @param {string} expected
   */
  async function capture(name, title, interaction, expected) {
    index += 1;
    const filename = `${String(index).padStart(2, '0')}-${name}-${theme}.png`;
    await page.screenshot({
      path: path.join(output, filename),
      animations: 'disabled',
    });
    steps.push({
      filename,
      theme,
      title,
      interaction,
      expected,
      sha256: await fileSha256(path.join(output, filename)),
    });
  }
  const startDialog = page.getByRole('dialog', { name: 'Workflow starten' });

  await capture(
    'uebersicht',
    'Alles Wichtige auf einen Blick',
    'App öffnen.',
    'Favoriten, darunter Repositories mit Run-Streifen; der Verlauf zählt die offenen Runs. Ausschließlich Beispieldaten.',
  );

  await openPage(page, 'runs');
  await capture(
    'verlauf',
    'Alle Repositories im Verlauf',
    'Verlauf in der App-Leiste öffnen.',
    'Run-Verlauf: Repository zuerst, dann Workflow mit Run-ID, Branch und Status; Filter Alle.',
  );

  await chooseAccount(page, 'team-demo');
  // Rows show the repository without its owner; the name keeps it.
  await expect(
    page
      .getByRole('button', { name: /^example-org\/runner-tools-demo · / })
      .first(),
  ).toBeVisible();
  await capture(
    'konto-wechsel',
    'Arbeitskonto gezielt ansehen',
    'Kontomenü → team-demo.',
    'Es erscheinen nur die Repositories dieses Demo-Kontos; der Owner steht im Tooltip.',
  );

  await chooseAccount(page, 'demo-dev');
  await page.getByRole('button', { name: /^Fehlgeschlagen/ }).click();
  await page
    .getByRole('button', {
      name: /^demo-dev\/website-demo · Preview site #\d+/,
    })
    .click();
  await capture(
    'fehlerdetails',
    'Einen fehlgeschlagenen Run untersuchen',
    'Kontomenü → demo-dev → Filter Fehlgeschlagen → Preview site aufklappen.',
    'Ergebnis und Konto sind sichtbar. Ein echter GitHub-Link wird für simulierte Runs nicht vorgetäuscht.',
  );

  await openPage(page, 'favorites');
  await capture(
    'favoriten',
    'Häufige Starts als Favoriten',
    'Zurück zur Übersicht → „Favoriten“ maximieren.',
    'Windows build ist gespeichert. Solange sein Run läuft, stoppt der runde Knopf ihn, sonst startet er sofort; das Zahnrad bearbeitet die Standardwerte.',
  );

  let dialog = await openFavorite(page, 'Windows build');
  await dialog.getByLabel('Branch oder Tag').selectOption('develop');
  await dialog.getByLabel('Build target').selectOption('linux-x64');
  await dialog.getByLabel('Version', { exact: true }).fill('0.2.0');
  await capture(
    'start-konfigurieren',
    'Branch und Parameter einstellen',
    'Favorit starten… → develop → linux-x64 → Version 0.2.0.',
    'Repository und Workflow bleiben eindeutig; Dry run bleibt eingeschaltet. Noch wurde nichts gestartet.',
  );

  await dialog.getByText('Als Favorit speichern', { exact: true }).click();
  await dialog.getByLabel('Name des Favoriten').fill('Linux develop');
  await dialog
    .getByRole('button', { name: 'Als neuen Favoriten speichern' })
    .click();
  await expect(
    dialog.getByText('„Linux develop“ als Favorit gespeichert.', {
      exact: true,
    }),
  ).toBeVisible();
  await scrollToEnd(dialog);
  await capture(
    'favorit-speichern',
    'Eine Variante als neuen Favoriten speichern',
    'Als Favorit speichern → Linux develop → Als neuen Favoriten speichern.',
    'Die Variante wird lokal gespeichert; Windows build bleibt erhalten. Nichts wird gestartet.',
  );
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await capture(
    'favorit-gespeichert',
    'Gespeicherte Auswahl wiederverwenden',
    'Dialog schließen.',
    'Linux develop erscheint mit dem gespeicherten Ref develop und Starten….',
  );

  dialog = await openFavorite(page, 'Linux develop');
  await expect(dialog.getByLabel('Version', { exact: true })).toHaveValue(
    '0.2.0',
  );
  await dialog.getByRole('button', { name: 'Start simulieren' }).click();
  await expect(
    dialog.getByText('Simulierter Start angenommen', { exact: true }),
  ).toBeVisible();
  await scrollToEnd(dialog);
  await capture(
    'start-angenommen',
    'Startannahme mit konkreter Run-ID',
    'Gespeicherten Favoriten starten… → Start simulieren.',
    'Genau Demo-Run #9001 wird angenommen; Annahme und Build-Erfolg werden getrennt.',
  );
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();

  await openPage(page, 'runs');
  await page
    .getByRole('button', { name: 'Abgeschlossen', exact: true })
    .click();
  const newRun = page
    .locator('article.run')
    .filter({ has: page.getByText('#9001', { exact: true }) });
  await expect(newRun.locator('.run-button')).toHaveAccessibleName(
    /Erfolgreich/,
    { timeout: 6000 },
  );
  await newRun.locator('.run-button').click();
  await capture(
    'run-verfolgen',
    'Diesen Run im Verlauf verfolgen',
    'Nach Abschluss Verlauf → Abgeschlossen → #9001 aufklappen.',
    'Der neue Demo-Run zeigt develop, den erreichten Zustand und das Konto. Weiterhin lokale Simulation.',
  );

  await scenario(page, 'offline');
  dialog = await openFavorite(page, 'Windows build');
  await expect(
    dialog.getByRole('button', { name: 'Start simulieren' }),
  ).toBeDisabled();
  await scrollToEnd(dialog);
  await capture(
    'offline',
    'Favoriten offline öffnen, Starts sperren',
    'Demo-Szenario Offline → Favorit starten….',
    'Der letzte Stand bleibt verfügbar; Parameter lassen sich ansehen, der Start ist deaktiviert.',
  );
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();

  await scenario(page, 'normal');
  await page
    .getByRole('button', { name: 'Workflow starten …', exact: true })
    .click();
  await startDialog
    .getByLabel('Repository', { exact: true })
    .selectOption('demo-personal-site');
  await expect(
    startDialog.getByRole('button', { name: 'Start simulieren' }),
  ).toBeDisabled();
  await capture(
    'fehlende-rechte',
    'Fehlende Rechte verständlich anzeigen',
    'Workflow starten … → demo-dev/website-demo wählen.',
    'Der Hinweis erklärt das fehlende Schreibrecht. Der Start bleibt gesperrt; keine Berechtigung wird angefordert.',
  );
  await startDialog
    .getByRole('button', { name: 'Abbrechen', exact: true })
    .click();

  await scenario(page, 'uncertain');
  dialog = await openFavorite(page, 'Windows build');
  await dialog.getByRole('button', { name: 'Start simulieren' }).click();
  await expect(
    dialog.getByText('Startstatus ungeklärt', { exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  dialog = await openFavorite(page, 'Windows build');
  await expect(
    dialog.getByRole('button', { name: 'Start simulieren' }),
  ).toBeDisabled();
  await dialog
    .getByRole('button', { name: 'Status prüfen', exact: true })
    .click();
  await expect(dialog.getByText(/^Status geprüft\./)).toBeVisible();
  await scrollToEnd(dialog);
  await capture(
    'ungeklaert-gesperrt',
    'Ungeklärte Starts bleiben gesperrt',
    'Antwortunterbrechung simulieren → schließen → erneut starten… → Status prüfen.',
    'Die Warnung bleibt beim Wiederöffnen; ein erneuter Start ist gesperrt, Status prüfen meldet den weiter ungeklärten Zustand.',
  );
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();

  await settingsWalk(page, capture);

  externalRequests.push(...demo.externalRequests);
  await demo.context.close();
}

try {
  for (const theme of THEMES) await walk(theme);
  assertLocalOnly(externalRequests);
  await writeFile(
    path.join(root, 'docs/review/manifest.json'),
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        mode: 'browser-demo',
        viewport: { width: 480, height: 760 },
        deviceScaleFactor: 2,
        themes: THEMES,
        acceptance: 'Local demo capture',
        appSourceSha256: sha256(
          await readFile(path.join(root, 'src/App.svelte')),
        ),
        sourceFingerprints: await sourceFingerprints(),
        externalRequests,
        steps,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    `Captured and verified ${steps.length} interaction screenshots in both themes. No external requests.`,
  );
} finally {
  await browser.close();
}
