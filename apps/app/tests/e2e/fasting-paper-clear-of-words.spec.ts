/**
 * On a wide window no line of the graph paper runs behind a word of the fasting cards.
 *
 * THE REPORT (review of the desktop pass, 2026-12-24, `/fasting` at 1311 px). A line of the paper ran through "PLAN
 * A FAST" and the next one through "Pick a window". Moving the paper only moved the line into the sentence under it:
 * the paper has a line every 28 px, and in German that sentence takes two lines of text 20 px apart.
 *
 * WHAT IS READ: the card's own ground, from a screenshot with everything on it hidden, in the box of every line of
 * text. It has to be the bare card colour there, and the paper still has to be somewhere on the card.
 *
 * @area diary-and-add
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

import { completeOnboarding, useLanguage } from './helpers';
import { settleFrames } from './layout-shift';

/** The window of the report, and the one where the card is a single column's width. */
const WIDTHS = [1311, 1024] as const;
const HEIGHT = 879;

const LANGUAGES = ['en', 'de'] as const;

/** One channel step on each of three channels: a gradient layer is shaded in floating point. */
const FLAT_FILL_INK_MAX = 3;

/** The faintest paper that still reads as paper, the same floor as `lcc-lineage-hero.spec.ts`. */
const PAPER_INK_MIN = 20;

/** The band every other hero wears, as the control. */
const BAND_STYLE =
  '--paper-cover: linear-gradient(to bottom, transparent 0, transparent 56px, hsl(var(--card)) 170px)';

interface GroundReading {
  /** The most any pixel of the card's upper part differs from the bare card. */
  paper: number;
  /** The words with paper behind them. */
  wordsOnPaper: string[];
}

function hero(page: Page): Locator {
  return page.locator('main .surface-brand');
}

/** Reads the ground of the card behind its words. */
async function readGround(page: Page): Promise<GroundReading> {
  await settleFrames(page);
  const lines = await hero(page).evaluate((card) => {
    const edge = card.getBoundingClientRect();
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const found: { text: string; x: number; y: number; width: number; height: number }[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = (node.textContent ?? '').trim();
      if (text === '' || node.parentElement?.checkVisibility({ visibilityProperty: true }) !== true) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        if (box.width < 1) continue;
        found.push({ text, x: box.left - edge.left, y: box.top - edge.top, width: box.width, height: box.height });
      }
    }
    return found;
  });
  const curtain = await page.addStyleTag({ content: 'main .surface-brand * { visibility: hidden !important; }' });
  const png = await hero(page).screenshot({ scale: 'css' });
  await curtain.evaluate((style) => style.parentNode?.removeChild(style));
  return page.evaluate(
    async ({ base64, boxes, flat }) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.codePointAt(0) ?? 0);
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      if (context === null) throw new Error('no 2d context to read the screenshot with');
      context.drawImage(bitmap, 0, 0);
      // Near the foot of the card there is no paper in any version of it.
      const bare = context.getImageData(bitmap.width / 2, bitmap.height - 8, 1, 1).data;
      const inkIn = (x: number, y: number, width: number, height: number): number => {
        const { data } = context.getImageData(Math.floor(x), Math.floor(y), Math.ceil(width), Math.ceil(height));
        let ink = 0;
        for (let at = 0; at < data.length; at += 4) {
          const distance =
            Math.abs(data[at] - bare[0]) + Math.abs(data[at + 1] - bare[1]) + Math.abs(data[at + 2] - bare[2]);
          ink = Math.max(ink, distance);
        }
        return ink;
      };
      return {
        paper: inkIn(2, 2, bitmap.width - 4, 60),
        wordsOnPaper: boxes.filter((box) => inkIn(box.x, box.y, box.width, box.height) > flat).map((box) => box.text),
      };
    },
    { base64: png.toString('base64'), boxes: lines, flat: FLAT_FILL_INK_MAX },
  );
}

/** Opens `/fasting` in every language and width and reads the card it draws. */
async function expectClearWords(page: Page, card: string): Promise<void> {
  for (const language of LANGUAGES) {
    await useLanguage(page, language);
    await page.goto('/fasting');
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await expect(hero(page)).toBeVisible();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: HEIGHT });
      const { paper, wordsOnPaper } = await readGround(page);
      expect(wordsOnPaper, `${card}, ${language}, ${width} px: words with a line behind them`).toEqual([]);
      expect(paper, `${card}, ${language}, ${width} px: the card keeps its paper`).toBeGreaterThan(PAPER_INK_MIN);
    }
  }
}

test('the paper of the plan card and of the running card stays clear of every word', async ({ page }) => {
  await completeOnboarding(page);
  await page.setViewportSize({ width: WIDTHS[0], height: HEIGHT });
  await expectClearWords(page, 'the plan');

  // THE CONTROL: the band of the other heroes runs behind the title, and the reading sees it.
  await hero(page).evaluate((card, style) => card.setAttribute('style', style), BAND_STYLE);
  expect((await readGround(page)).wordsOnPaper, 'CONTROL: the full band must be seen').not.toEqual([]);

  await hero(page).locator('button[type="submit"]').click();
  // By attribute: the clock stands inside the ring's progressbar, whose children have no role of their own.
  await expect(hero(page).locator('[role="timer"]')).toBeVisible();
  await expectClearWords(page, 'the running fast');
});
