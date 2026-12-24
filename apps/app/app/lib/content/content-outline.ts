/**
 * The section headings of a content page as link targets, for the list beside a long legal text.
 *
 * Pure, and the same on the server and the client, so the ids are in the first paint and a link to one works on a
 * hard load.
 */
import type { ContentBlock, ContentInline } from '#app/lib/content/markdown';

/** One entry of the list: the heading's words and the id it stands under. */
export interface OutlineEntry {
  id: string;
  text: string;
}

/** Fewer sections than this and the page itself is the list. */
const OUTLINE_MIN_SECTIONS = 4;

/** The words of a run, without its marks. */
function plainText(runs: readonly ContentInline[]): string {
  return runs
    .map((run) => {
      if (run.kind === 'text') return run.text;
      if (run.kind === 'break') return ' ';
      return plainText(run.children);
    })
    .join('');
}

/** `Your rights (Art. 15)` as `your-rights-art-15`. Letters outside ASCII keep their base letter. */
function slugOf(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll(/\p{M}/gu, '')
    .replaceAll(/[^\p{L}\p{N}]+/gu, '-')
    .replaceAll(/^-|-$/g, '');
}

/**
 * The level 2 headings of a page, each with an id no other heading of the page has.
 *
 * @param blocks - the page's body.
 * @returns the entry of each heading block, in the order of the page. Empty for a short page, which draws no list.
 */
export function outlineOf(blocks: readonly ContentBlock[]): ReadonlyMap<ContentBlock, OutlineEntry> {
  const entries = new Map<ContentBlock, OutlineEntry>();
  const timesSeen = new Map<string, number>();
  for (const block of blocks) {
    if (block.kind !== 'heading' || block.level !== 2) continue;
    const text = plainText(block.children);
    const slug = slugOf(text);
    const count = (timesSeen.get(slug) ?? 0) + 1;
    timesSeen.set(slug, count);
    entries.set(block, { id: count === 1 ? slug : `${slug}-${count}`, text });
  }
  return entries.size < OUTLINE_MIN_SECTIONS ? new Map() : entries;
}
