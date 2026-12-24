import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { FIGURE_CLASS } from '../../app/components/figures';

/**
 * `<Figures>` cuts a sentence into spans, one per number, inside a bare wrapper span. A test that
 * reads a whole sentence, or the class of the element around it, unwraps those spans first. All
 * other markup stays, so a locator on a class or an attribute keeps its meaning.
 */
const FIGURE_OPEN = `<span class="${FIGURE_CLASS.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}">`;
const FIGURE_SPAN = new RegExp(`${FIGURE_OPEN}([^<]*)</span>`, 'g');

/** A span with no attribute around text and figures only: what `<Figures>` draws. */
const BARE_SPAN = new RegExp(`<span>((?:[^<]|${FIGURE_OPEN}[^<]*</span>)*)</span>`, 'g');

export function unwrapFigures(markup: string): string {
  return markup.replace(BARE_SPAN, '$1').replace(FIGURE_SPAN, '$1');
}

/** `renderToStaticMarkup` with the sentences whole again. */
export function renderUnwrapped(element: ReactElement): string {
  return unwrapFigures(renderToStaticMarkup(element));
}
