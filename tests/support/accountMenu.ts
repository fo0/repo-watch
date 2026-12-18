import type { Page } from './test';

/** The open account menu and its entries, as both account-menu specs address them. */
export const menu = (page: Page) =>
  page.getByRole('menu', { name: 'Konto wechseln', exact: true });
export const radio = (page: Page, name: string) =>
  page.getByRole('menuitemradio', { name, exact: true });
export const action = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true });
export const status = (page: Page) =>
  page.getByRole('status', { name: 'Aktives Konto', exact: true });
/** The shown account names in the open menu, without the avatar letters. */
export const accountNames = (page: Page) =>
  page.getByRole('menuitemradio').locator('.menu-item-label');
