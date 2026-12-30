'use strict';
// Maps-link resolution (Fase 6): Core resolves a pasted Google Maps link
// into watch points. Coordinates are never fabricated; unresolvable links
// fail with typed errors. All fixtures are fictional.
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveMapsLink, parseKml } = require('../src/mata-dewa/proactive/maps-link.cjs');

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Peta Uji Aset</name>
<Placemark><name>Gardu Uji A</name><Point><coordinates>106.9000,-6.3000,0</coordinates></Point></Placemark>
<Placemark><name>Area Uji B</name><Polygon><outerBoundaryIs><LinearRing><coordinates>106.80,-6.20,0 106.90,-6.20,0 106.90,-6.30,0 106.80,-6.30,0 106.80,-6.20,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Document></kml>`;

function stubHttp(routes) {
  return async (url) => {
    if (url.includes('/maps/d/kml')) return { status: 200, body: KML };
    const r = routes[url];
    if (!r) return { status: 404 };
    return r;
  };
}

test('pin short link resolves through the redirect to place coordinates + name', async () => {
  const httpGet = stubHttp({
    'https://goo.gl/maps/pin123': { status: 302, location: 'https://www.google.com/maps/place/Monumen+Uji/@-6.1754,106.8272,17z' },
  });
  const r = await resolveMapsLink('https://goo.gl/maps/pin123', { httpGet });
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'point');
  assert.equal(r.points.length, 1);
  assert.equal(r.points[0].lat, -6.1754);
  assert.equal(r.points[0].lon, 106.8272);
  assert.equal(r.points[0].name, 'Monumen Uji');
  assert.equal(r.sourceUrl, 'https://goo.gl/maps/pin123');
});

test('full maps URL with @coords resolves without any fetch', async () => {
  const r = await resolveMapsLink('https://www.google.com/maps/@-6.2000,106.8000,15z', { httpGet: async () => { throw new Error('must not fetch'); } });
  assert.equal(r.ok, true);
  assert.deepEqual([r.points[0].lat, r.points[0].lon], [-6.2, 106.8]);
});

test('My Maps link imports every placemark from the public KML export', async () => {
  const httpGet = stubHttp({
    'https://goo.gl/maps/mm123': { status: 302, location: 'https://www.google.com/maps/d/viewer?mid=TESTMID123456&usp=sharing' },
  });
  const r = await resolveMapsLink('https://goo.gl/maps/mm123', { httpGet });
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'mymaps');
  assert.equal(r.mapTitle, 'Peta Uji Aset');
  assert.equal(r.points.length, 2);
  assert.equal(r.points[0].name, 'Gardu Uji A');
  assert.deepEqual([r.points[0].lat, r.points[0].lon], [-6.3, 106.9]);
  assert.equal(r.points[1].kind, 'area');
  assert.ok(Math.abs(r.points[1].lat - -6.25) < 0.001 && Math.abs(r.points[1].lon - 106.85) < 0.001, 'polygon centroid');
});

test('broken and foreign links fail honestly, never with invented coordinates', async () => {
  const httpGet = stubHttp({});
  assert.deepEqual(await resolveMapsLink('https://goo.gl/maps/dead', { httpGet }), { ok: false, error: 'REDIRECT_FAILED' });
  assert.deepEqual(await resolveMapsLink('https://example.com/maps/place/x', { httpGet }), { ok: false, error: 'NOT_A_MAPS_LINK' });
  assert.deepEqual(await resolveMapsLink('not a url', { httpGet }), { ok: false, error: 'NOT_A_MAPS_LINK' });
});

test('a maps page without coordinates reports NO_COORDS_FOUND', async () => {
  const httpGet = stubHttp({ 'https://www.google.com/maps/place/Somewhere': { status: 200, body: '<html>no coords here</html>' } });
  const r = await resolveMapsLink('https://www.google.com/maps/place/Somewhere', { httpGet });
  assert.deepEqual(r, { ok: false, error: 'NO_COORDS_FOUND' });
});

test('parseKml skips placemarks without coordinates', () => {
  const { points } = parseKml('<kml><Document><name>X</name><Placemark><name>NoCoords</name></Placemark><Placemark><name>P</name><Point><coordinates>107.0,-6.9</coordinates></Point></Placemark></Document></kml>');
  assert.equal(points.length, 1);
  assert.equal(points[0].name, 'P');
});
