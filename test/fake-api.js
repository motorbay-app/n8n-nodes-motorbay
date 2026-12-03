'use strict';
// A fake Motorbay API for the tests. It answers with real responses
// captured from api.motorbay.app on 16 Oct 2026, with the plate, VIN and
// vehicle id replaced by synthetic ones (test/fixtures), enforces
// the X-Api-Key header like the API, and records every request so the tests
// can check exactly what the app sent.
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

const VALID_KEY = 'mbk_test_n8n_valid_key_0001';
const fx = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
const FOUND_PLATE = 'AB12345';
const FOUND_VIN = fx('lookup-plate.json').vin;

const problem = (status, code, title, extra = {}) => ({
  type: 'https://tools.ietf.org/html/rfc9110',
  title,
  status,
  code,
  requestId: '0HNTEST:00000001',
  ...extra,
});

// Plates are read as the API reads them: case, spaces and hyphens ignored.
const norm = (s) => decodeURIComponent(s).replace(/[\s-]/g, '').toUpperCase();
const isVin = (s) => /^[A-HJ-NPR-Z0-9]{17}$/i.test(s);
const validPlate = (s) => /^[A-Z0-9ÆØÅ]{1,10}$/.test(s);

async function startFakeApi() {
  const api = { url: '', requests: [], override: null };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      api.requests.push({
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        key: req.headers['x-api-key'],
        userAgent: req.headers['user-agent'],
        body: body ? JSON.parse(body) : undefined,
      });
      const send = (status, json, headers = {}) => {
        res.writeHead(status, {
          'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
          ...headers,
        });
        res.end(json === undefined ? '' : JSON.stringify(json));
      };
      if (api.override) {
        const o = api.override;
        return send(o.status, o.body, o.headers);
      }
      const key = req.headers['x-api-key'];
      if (!key) return send(401, fx('no-key.json'));
      if (key !== VALID_KEY) return send(401, problem(401, 'ApiKeyInvalid', 'API key not valid'));

      const p = url.pathname;
      let m;
      if (req.method === 'GET' && p === '/v1/usage') return send(200, fx('usage.json'));
      if (req.method === 'GET' && (m = p.match(/^\/v1\/vehicles\/lookup\/([^/]+)$/))) {
        const v = norm(m[1]);
        if (isVin(v)) return v === FOUND_VIN ? send(200, fx('lookup-plate.json')) : send(404, fx('notfound.json'));
        if (!validPlate(v)) return send(400, fx('invalid-plate.json'));
        return v === FOUND_PLATE ? send(200, fx('lookup-plate.json')) : send(404, fx('notfound.json'));
      }
      if (req.method === 'GET' && (m = p.match(/^\/v1\/vehicles\/(plate|vin)\/([^/]+)\/check$/))) {
        const v = norm(m[2]);
        if (m[1] === 'plate' && !validPlate(v)) return send(400, fx('invalid-plate.json'));
        const hit = m[1] === 'plate' ? v === FOUND_PLATE : v === FOUND_VIN;
        return hit ? send(200, api.checkBody || fx('check-plate.json')) : send(404, fx('notfound.json'));
      }
      if (req.method === 'POST' && p === '/v1/vehicles/plates') {
        // The real API answers 415 without a JSON content type (seen live on
        // 16 Oct when a module forgot it).
        if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
          return send(415, problem(415, 'UnsupportedMediaType', 'UnsupportedMediaType'));
        }
        const plates = (JSON.parse(body || '{}').plates) || [];
        if (plates.length < 1 || plates.length > 500) {
          return send(400, problem(400, 'ValidationFailed', 'The request is not valid', { errors: { Plates: ['plates must hold 1 to 500 registration numbers.'] } }));
        }
        const [found, missing, invalid] = fx('batch.json').results;
        const results = plates.map((plate) => {
          const n = norm(plate);
          if (!validPlate(n)) return { ...invalid, plate };
          if (n === FOUND_PLATE) return { ...found, plate };
          return { ...missing, plate, normalizedPlate: n };
        });
        return send(200, { results });
      }
      return send(404, problem(404, 'RouteNotFound', 'No such endpoint'));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  api.url = `http://127.0.0.1:${server.address().port}`;
  api.close = () => new Promise((r) => server.close(r));
  api.last = () => api.requests[api.requests.length - 1];
  return api;
}

module.exports = { startFakeApi, VALID_KEY, FOUND_PLATE, FOUND_VIN, fx, problem };
