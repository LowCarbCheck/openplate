/**
 * The door pages on an instance with no core server: `/sign-in`, `/forgot` and `/study`.
 *
 * THE BUG THIS PINS. `/forgot` said that a link was on its way and, one line lower, that accounts are turned off.
 * It and `/study` then had nothing to press, so the only way out was the browser's own Back.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterProvider, createMemoryRouter } from 'react-router';

import { withI18n } from './trends-i18n-harness';
import type { PublicConfig } from '../../app/config/public-config';
import Forgot from '../../app/routes/forgot';
import SignIn from '../../app/routes/sign-in';
import StudyConsole from '../../app/routes/study._index';

/** The page as the server sends it, on an instance whose core server is `coreUrl`. */
function renderDoor(Door: ComponentType, coreUrl: string | null): string {
  const publicConfig: PublicConfig = {
    coreUrl,
    syncServerUrl: coreUrl,
    analytics: null,
    instancePreset: null,
    managed: false,
    foodDbBackfill: false,
  };
  const router = createMemoryRouter(
    [
      {
        id: 'root',
        path: '/',
        loader: () => ({ publicConfig }),
        children: [{ index: true, element: withI18n(createElement(Door)) }],
      },
    ],
    { initialEntries: ['/'], hydrationData: { loaderData: { root: { publicConfig } } } },
  );
  return renderToStaticMarkup(createElement(RouterProvider, { router }));
}

/** Is there a link to the first screen? */
function hasWayBack(markup: string): boolean {
  return /<a\b[^>]*href="\/welcome"[^>]*>Back<\/a>/u.test(markup);
}

const DOORS: [string, ComponentType][] = [
  ['/sign-in', SignIn],
  ['/forgot', Forgot],
  ['/study', StudyConsole],
];

describe('a door page with accounts off', () => {
  for (const [path, Door] of DOORS) {
    it(`${path} has a way back`, () => {
      assert.ok(hasWayBack(renderDoor(Door, null)), `${path} is a dead end`);
      // CONTROL: with a core server the page does its own job, and the button is not there.
      assert.ok(!hasWayBack(renderDoor(Door, 'https://core.example.test')), `${path} draws it always`);
    });
  }

  it('/forgot does not promise a link it cannot send', () => {
    const off = renderDoor(Forgot, null);
    assert.ok(off.includes('Accounts are turned off on this server.'), off);
    assert.ok(!off.includes('we will send you a link'), off);
    // CONTROL: where accounts are on, the promise is the page's own sentence.
    assert.ok(renderDoor(Forgot, 'https://core.example.test').includes('we will send you a link'));
  });
});
