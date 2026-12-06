import { expect, test as base } from '@playwright/test';

const SETTLE_MS = 100;

export const test = base.extend<{ cspViolations: string[] }>({
  cspViolations: [
    async ({ page }, use) => {
      const violations: string[] = [];
      await page.exposeFunction('reportCspViolation', (directive: string) => {
        violations.push(directive);
      });
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', event => {
          void (
            window as unknown as { reportCspViolation: (d: string) => Promise<void> }
          ).reportCspViolation(event.violatedDirective);
        });
      });
      await use(violations);
      await page.evaluate(
        ms =>
          new Promise<void>(resolve => {
            requestAnimationFrame(() => {
              setTimeout(resolve, ms);
            });
          }),
        SETTLE_MS
      );
      expect(violations).toEqual([]);
    },
    { auto: true },
  ],
});
