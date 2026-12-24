import type { Page } from '@playwright/test';

/**
 * One font on every machine, for specs that measure what fits: the panel's
 * own list of fonts ends at whatever the machine has. Playwright installs
 * Liberation Sans with its system packages; Arial has the same widths.
 */
export const useMeasuredFont = (page: Page) =>
  page.addStyleTag({
    content: ":root { font-family: 'Liberation Sans', Arial, sans-serif; }",
  });
