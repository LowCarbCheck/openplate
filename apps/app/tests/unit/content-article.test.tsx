/**
 * The renderer for a content page (`app/components/content-article.tsx`,
 * M246 spec 01): a parsed tree in, React elements out.
 *
 * The trees here are built by hand rather than parsed, on purpose. The parser
 * refuses raw HTML and a bad link target before a tree exists, so the only way
 * to ask the RENDERER what it does with one is to hand it a tree the parser
 * would never produce. That is the second lock: a tree that reached the client
 * some other way still cannot inject markup or a `javascript:` link.
 *
 * Rendered inside a memory data router, because an app path is drawn with the
 * router's `Link`, which needs one.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterProvider, createMemoryRouter } from 'react-router';

import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { z } from 'zod';

import { ContentArticle, ContentBlocks } from '../../app/components/content-article';
import { parseContentDocument, type ContentBlock, type ContentInline } from '../../app/lib/content/markdown';
import { withI18n } from './trends-i18n-harness';
import { unwrapFigures } from './unwrap-figures';

function render(element: ReactElement): string {
  const router = createMemoryRouter([{ path: '*', element: withI18n(element) }], { initialEntries: ['/terms'] });
  return renderToStaticMarkup(createElement(RouterProvider, { router }));
}

function paragraph(children: ContentInline[]): ContentBlock {
  return { kind: 'paragraph', children };
}

function link(href: string): ContentBlock {
  return paragraph([{ kind: 'link', href, children: [{ kind: 'text', text: 'the link' }] }]);
}

describe('text is drawn as text', () => {
  it('escapes a tag in a text run instead of drawing it', () => {
    const markup = render(createElement(ContentBlocks, { blocks: [paragraph([{ kind: 'text', text: '<script>alert(1)</script>' }])] }));
    assert.ok(markup.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), markup);
    assert.ok(!markup.includes('<script>'), 'a script element was drawn');
  });

  it('CONTROL: a strong run IS drawn as an element, so the check above can tell the two apart', () => {
    const markup = render(
      createElement(ContentBlocks, { blocks: [paragraph([{ kind: 'strong', children: [{ kind: 'text', text: 'bold' }] }])] }),
    );
    assert.ok(markup.includes('<strong>bold</strong>'), markup);
  });

  it('has no path that injects markup in its source', () => {
    const source = readFileSync(fileURLToPath(new URL('../../app/components/content-article.tsx', import.meta.url)), 'utf8');
    // The file's own comment names the prop to say it is absent, so the check reads code, not comments.
    const code = source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /dangerouslySetInnerHTML|innerHTML/);
    // CONTROL: the same check on a line that does inject markup answers yes.
    assert.match('<p dangerouslySetInnerHTML={{ __html: text }} />', /dangerouslySetInnerHTML|innerHTML/);
  });
});

describe('links', () => {
  it('draws an app path through the router, as a plain href on the page', () => {
    const markup = render(createElement(ContentBlocks, { blocks: [link('/imprint')] }));
    assert.match(markup, /<a [^>]*href="\/imprint"[^>]*>the link<\/a>/);
    assert.doesNotMatch(markup, /target="_blank"/);
  });

  it('opens an https link in a new tab with no opener and no referrer', () => {
    const markup = render(createElement(ContentBlocks, { blocks: [link('https://example.org')] }));
    assert.match(markup, /href="https:\/\/example.org"/);
    assert.match(markup, /rel="noopener noreferrer"/);
    assert.match(markup, /target="_blank"/);
  });

  it('draws mailto and tel as plain anchors', () => {
    assert.match(render(createElement(ContentBlocks, { blocks: [link('mailto:someone@example.org')] })), /href="mailto:someone@example.org"/);
    assert.match(render(createElement(ContentBlocks, { blocks: [link('tel:+000')] })), /href="tel:\+000"/);
  });

  for (const target of ['javascript:alert(1)', 'data:text/html,x', '//example.org', 'http://example.org']) {
    it(`draws the text of a ${target.split(':')[0]} link with no anchor at all`, () => {
      const markup = render(createElement(ContentBlocks, { blocks: [link(target)] }));
      assert.doesNotMatch(markup, /<a\b/, markup);
      assert.match(markup, /the link/);
    });
  }
});

describe('blocks', () => {
  it('draws the lead at the lead size and later paragraphs at the body size', () => {
    const blocks: ContentBlock[] = [
      paragraph([{ kind: 'text', text: 'Lead' }]),
      { kind: 'heading', level: 2, children: [{ kind: 'text', text: 'Heading' }] },
      paragraph([{ kind: 'text', text: 'Body' }]),
    ];
    const markup = render(createElement(ContentBlocks, { blocks, hasLead: true }));
    assert.match(markup, /<p class="[^"]*text-lg[^"]*">Lead<\/p>/);
    assert.match(markup, /<p class="leading-7">Body<\/p>/);
    // CONTROL: without a lead, the first paragraph is body-sized too.
    assert.match(render(createElement(ContentBlocks, { blocks })), /<p class="leading-7">Lead<\/p>/);
  });

  it('draws a parsed file with a list, a definition list and a hard break', () => {
    const document = parseContentDocument({
      source: '---\ntitle: T\nupdated: 2026-01-15\n---\n\nLine one\\\nline two\n\n- a\n- b\n\n1. c\n\nTerm\n: Def\n',
      sections: [],
    });
    const markup = render(createElement(ContentBlocks, { blocks: document.body }));
    assert.match(markup, /Line one<br\/>line two/);
    assert.match(markup, /<ul><li>a<\/li><li>b<\/li><\/ul>/);
    assert.match(markup, /<ol><li>c<\/li><\/ol>/);
    assert.match(markup, /<dl><div><dt>Term<\/dt><dd>Def<\/dd><\/div><\/dl>/);
  });
});

describe('the article', () => {
  const props = { title: 'A fixture page', updated: '2026-01-15', language: 'en', blocks: [] };

  it('draws the title as the h1 and the date in the reader’s language, in the prose face', () => {
    const markup = render(createElement(ContentArticle, props));
    assert.match(markup, /<article class="font-prose [^"]*" lang="en">/);
    assert.match(markup, /<h1 [^>]*>A fixture page<\/h1>/);
    assert.match(unwrapFigures(markup), /Last updated: January 15, 2026/);
  });

  it('leaves the date out where the page asks, as a receipt does', () => {
    const markup = render(createElement(ContentArticle, { ...props, hasUpdatedLine: false }));
    assert.doesNotMatch(markup, /Last updated/);
  });
});

function heading(text: string): ContentBlock {
  return { kind: 'heading', level: 2, children: [{ kind: 'text', text }] };
}

describe('the list of sections beside a long page', () => {
  const page = { title: 'A long page', updated: '2026-01-15', language: 'en' };

  it('links each section to the heading that carries its id, and is hidden below lg', () => {
    const blocks = ['One', 'Two', 'Three', 'Four'].map(heading);
    const markup = render(createElement(ContentArticle, { ...page, blocks }));
    assert.match(markup, /<nav aria-label="A long page"[^>]*class="[^"]*\bhidden\b[^"]*\blg:block\b/);
    for (const id of ['one', 'two', 'three', 'four']) {
      assert.match(markup, new RegExp(`<h2 [^>]*id="${id}"`), `no heading carries ${id}`);
      assert.match(markup, new RegExp(`<a href="#${id}"`), `no link goes to ${id}`);
    }
  });

  it('CONTROL: a short page draws no list and no ids', () => {
    const markup = render(createElement(ContentArticle, { ...page, blocks: ['One', 'Two'].map(heading) }));
    assert.doesNotMatch(markup, /<nav\b/);
    assert.doesNotMatch(markup, /<h2 [^>]*id=/);
  });
});

/** The part of a shipped catalog the subtitle checks read, parsed so a renamed key fails here. */
const subtitleCatalogSchema = z.looseObject({
  declarations: z.looseObject({
    withdraw: z.looseObject({ subtitle: z.string() }),
    cancel: z.looseObject({ subtitle: z.string() }),
  }),
});

/** One shipped catalog, read off disk and checked for the two subtitle keys. */
function shippedCatalog(locale: string): z.infer<typeof subtitleCatalogSchema> {
  const url = new URL(`../../app/i18n/locales/${locale}/common.json`, import.meta.url);
  return subtitleCatalogSchema.parse(JSON.parse(readFileSync(fileURLToPath(url), 'utf8')));
}

const CATALOGS = { en: shippedCatalog('en'), de: shippedCatalog('de'), fr: shippedCatalog('fr') };

/** An English reader's i18n, holding three catalogs, so a page in another language can be drawn in it. */
const threeLanguages = createInstance();
void threeLanguages.init({
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'common',
  ns: ['common'],
  resources: { en: { common: CATALOGS.en }, de: { common: CATALOGS.de }, fr: { common: CATALOGS.fr } },
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

function renderInThreeLanguages(element: ReactElement): string {
  const wrapped = createElement(I18nextProvider, { i18n: threeLanguages }, element);
  const router = createMemoryRouter([{ path: '*', element: wrapped }], { initialEntries: ['/widerrufen'] });
  return renderToStaticMarkup(createElement(RouterProvider, { router }));
}

/** The text of the subtitle drawn right after the h1, or `null` when there is none. */
function subtitleAfterHeading(markup: string): string | null {
  return /<\/h1><p [^>]*data-slot="content-subtitle"[^>]*>([^<]*)<\/p>/.exec(markup)?.[1] ?? null;
}

describe('the subtitle under a statutory German heading (M265/06)', () => {
  const page = { title: 'Vertrag widerrufen', updated: '2026-01-15', blocks: [] };

  it('draws the catalog line right after the h1 on an English page', () => {
    const markup = renderInThreeLanguages(
      createElement(ContentArticle, { ...page, language: 'en', subtitleKey: 'declarations.withdraw.subtitle' }),
    );
    assert.equal(subtitleAfterHeading(markup), CATALOGS.en.declarations.withdraw.subtitle);
  });

  it('speaks the page language, not the reader language', () => {
    const markup = renderInThreeLanguages(
      createElement(ContentArticle, { ...page, language: 'fr', subtitleKey: 'declarations.cancel.subtitle' }),
    );
    assert.equal(subtitleAfterHeading(markup), CATALOGS.fr.declarations.cancel.subtitle);
    // CONTROL: the French line is not the English one, so the check above can tell them apart.
    assert.notEqual(CATALOGS.fr.declarations.cancel.subtitle, CATALOGS.en.declarations.cancel.subtitle);
  });

  it('CONTROL: a German page draws no subtitle, because its heading already says it', () => {
    const markup = renderInThreeLanguages(
      createElement(ContentArticle, { ...page, language: 'de', subtitleKey: 'declarations.withdraw.subtitle' }),
    );
    assert.doesNotMatch(markup, /data-slot="content-subtitle"/);
    assert.match(markup, /<h1 [^>]*>Vertrag widerrufen<\/h1>/);
  });

  it('CONTROL: a page that names no subtitle draws none', () => {
    const markup = renderInThreeLanguages(createElement(ContentArticle, { ...page, language: 'en' }));
    assert.doesNotMatch(markup, /data-slot="content-subtitle"/);
  });
});
