import test from 'node:test';
import assert from 'node:assert/strict';
import { sollLaufen } from '../src/ferien.mjs';

const faelle = [
  // [Auslöser, Zeit in UTC, erwartet, Beschreibung]
  ['wecker', '2026-12-22T22:59:00Z', true, 'letzter Schultag, 23:59 Berlin'],
  ['wecker', '2026-12-22T23:00:00Z', false, 'erster Ferientag, 0:00 Berlin'],
  ['wecker', '2026-12-23T06:00:00Z', false, 'Ferien morgens'],
  ['wecker', '2026-12-23T14:00:20Z', true, 'Ferien 15:00'],
  ['wecker', '2026-12-23T14:15:05Z', false, 'Ferien 15:15'],
  ['schedule', '2026-12-23T14:00:20Z', false, 'GitHub-Zeitplan pausiert in den Ferien'],
  ['hand', '2026-12-24T09:00:00Z', true, 'App geht immer'],
  ['push', '2026-12-24T09:00:00Z', true, 'Push geht immer'],
  ['wecker', '2026-12-31T22:59:00Z', false, 'Silvester noch Ferien'],
  ['wecker', '2026-12-31T23:00:00Z', true, 'ab 1.1. wieder normal (3 Tage vor Schulbeginn)'],
  ['schedule', '2027-01-04T05:00:00Z', true, 'erster Schultag'],
  ['wecker', '2027-07-05T13:00:20Z', true, 'Sommerzeit: 15:00 Berlin'],
  ['wecker', '2027-07-05T14:00:20Z', false, 'Sommerzeit: 16:00 Berlin'],
];
for (const [ausloeser, zeit, erwartet, name] of faelle) {
  test(name, () => assert.equal(sollLaufen(ausloeser, new Date(zeit)), erwartet));
}
