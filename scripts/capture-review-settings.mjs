/*
 * The last steps of the review walk in capture-review.mjs: an empty search,
 * the theme setting and the GitHub connection preview with the demo token.
 */
import { expect } from '@playwright/test';
import { openPage, openSettings } from './capture-support.mjs';

/**
 * @param {import('@playwright/test').Page} page
 * @param {(name: string, title: string, interaction: string, expected: string) => Promise<void>} capture
 */
export async function settingsWalk(page, capture) {
  await openPage(page, 'overview');
  await page.locator('.search-field input').fill('unmatched-query');
  await expect(
    page.getByRole('heading', { name: 'Keine Treffer', exact: true }),
  ).toBeVisible();
  await capture(
    'leere-suche',
    'Auch eine erfolglose Suche hat einen nächsten Schritt',
    'In der Übersicht nach unmatched-query suchen.',
    'Ein gemeinsamer Leerzustand statt drei leerer Sektionen; „Suche leeren“ führt zurück.',
  );
  await page
    .getByRole('button', { name: 'Suche leeren', exact: true })
    .first()
    .click();

  const settings = await openSettings(page, 'App');
  await expect(
    // „Sprache“ has a „System“ choice too; this one is the theme's.
    settings
      .getByRole('radiogroup', { name: 'Darstellung' })
      .getByRole('radio', { name: 'System', exact: true }),
  ).toBeChecked();
  await capture(
    'darstellung',
    'Hell, dunkel oder wie das System',
    'Einstellungen → App.',
    '„Darstellung“ mit System, Hell und Dunkel; System folgt dem Betriebssystem.',
  );

  await settings.getByRole('tab', { name: 'Konten', exact: true }).click();
  await settings
    .getByRole('button', { name: 'Konto hinzufügen', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'GitHub verbinden' });
  await expect(
    dialog.getByRole('radio', { name: /Mit GitHub anmelden/ }),
  ).toBeDisabled();
  await capture(
    'github-verbinden',
    'GitHub verbinden',
    'Einstellungen → Konto hinzufügen.',
    'Erst die Anmeldeart: Browser-Anmeldung pausiert, lokale Anmeldung nur in der Desktop-App, Token vorausgewählt.',
  );
  await dialog.getByRole('button', { name: 'Weiter', exact: true }).click();
  await dialog.getByLabel('Beispiel-Token').fill('demo-token');
  await capture(
    'token-alternative',
    'Mit Token verbinden',
    'Weiter → ausschließlich demo-token eingeben.',
    'Maskiertes Eingabefeld und die benötigten Rechte in einer Zeile; der Beispielwert wird nur geprüft und verworfen.',
  );
  await dialog.getByRole('button', { name: 'Verbinden', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/demo-dev simuliert verbunden/)).toBeVisible();
  await capture(
    'token-verworfen',
    'Der Beispiel-Token wird nicht gespeichert',
    'Verbinden.',
    'Der Dialog schließt von selbst; die Meldung bestätigt die simulierte Verbindung.',
  );
}
