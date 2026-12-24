/**
 * The list of sections beside a long content page (`app/lib/content/content-outline.ts`): which headings are in it,
 * and the ids its links point at.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { outlineOf } from '../../app/lib/content/content-outline';
import type { ContentBlock } from '../../app/lib/content/markdown';

function heading(text: string, level: 2 | 3 = 2): ContentBlock {
  return { kind: 'heading', level, children: [{ kind: 'text', text }] };
}

const FOUR = [
  heading('Who is responsible'),
  heading('Your rights (Art. 15)'),
  heading('Fotos für die KI'),
  heading('Contact'),
];

function idsOf(blocks: readonly ContentBlock[]): string[] {
  return [...outlineOf(blocks).values()].map((entry) => entry.id);
}

describe('outlineOf', () => {
  it('names each section by its words, in the order of the page', () => {
    assert.deepEqual(idsOf(FOUR), ['who-is-responsible', 'your-rights-art-15', 'fotos-fur-die-ki', 'contact']);
  });

  it('is empty for a page with three sections, and not for one with four', () => {
    assert.deepEqual(idsOf(FOUR.slice(0, 3)), []);
    assert.equal(idsOf(FOUR).length, 4);
  });

  it('leaves out a level 3 heading, and does not count it either', () => {
    assert.deepEqual(idsOf([...FOUR.slice(0, 3), heading('A detail', 3)]), []);
    assert.equal(idsOf([...FOUR, heading('A detail', 3)]).length, 4);
  });

  it('gives two sections with the same words two ids', () => {
    assert.deepEqual(idsOf([...FOUR, heading('Contact')]).slice(-2), ['contact', 'contact-2']);
  });

  it('reads the words out of a marked run', () => {
    const marked: ContentBlock = {
      kind: 'heading',
      level: 2,
      children: [
        { kind: 'text', text: 'What the ' },
        { kind: 'strong', children: [{ kind: 'text', text: 'server' }] },
      ],
    };
    assert.deepEqual(outlineOf([marked, ...FOUR]).get(marked), { id: 'what-the-server', text: 'What the server' });
  });
});
