// Sites Aybo knows how to work without a browser.
//
// The browser is the fallback, not the plan: for a site whose own requests we know, signing in and
// reading is a handful of HTTP calls — faster, cheaper, and it cannot fail because a button moved.
// Every adapter is data plus two functions (login, read) and is matched by host, so a site with no
// adapter simply keeps using the browser exactly as it does today.

import * as form from './form.js';

/*
 * One entry per site we have actually checked, with the address of its login page and the engine that
 * knows how to sign in there. Empty until a site is verified end to end: a site with no entry keeps
 * using the browser, which is what runs today. The generic form engine is `form.js`.
 */
const ADAPTERS = [];

/** Register a site we have checked. Kept here so the registry stays data, never a guess. */
export function register(entry) {
  if (!entry || !Array.isArray(entry.hosts) || !entry.hosts.length) return false;
  ADAPTERS.push(entry);
  return true;
}

/** The adapter for a saved site, or null when the site is not one we know. */
export function adapterFor(site) {
  const key = String(site || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!key) return null;
  for (const a of ADAPTERS) {
    if (a.hosts.some((h) => key === h || key.startsWith(h + '/') || key.endsWith('.' + h))) return a;
  }
  return null;
}

/** What a site is called in a sentence: the host, without a path or a scheme. */
export function hostOfSite(site) {
  return String(site || '').toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
}
