'use strict';
// The Motorbay node against the fake API (test/fake-api.js). Each test
// names what it holds. Run with `npm test` (builds dist first).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startFakeApi, VALID_KEY, FOUND_PLATE, FOUND_VIN, fx } = require('./fake-api');
const { context, run, Motorbay, MotorbayApi } = require('./harness');

const INPUT_MESSAGE =
	'Plate or VIN must be 1 to 17 letters (Æ, Ø and Å too), digits, spaces or hyphens. Nothing was sent to Motorbay.';
const UA = `motorbay-n8n/${require('../package.json').version}`;
const BASE_URL_MESSAGE = 'The Base URL must start with https://. Nothing was sent to Motorbay.';
const { baseUrlOf } = require('../dist/nodes/Motorbay/shared.js');

let api;
let creds;
before(async () => {
	api = await startFakeApi();
	creds = { apiKey: VALID_KEY, baseUrl: api.url };
});
after(() => api.close());

const fresh = () => {
	api.requests.length = 0;
	api.override = null;
	api.checkBody = null;
};
const ctxFor = (params, extra = {}) => context({ params, credentials: creds, ...extra });

// --- description and credential --------------------------------------

test('the node offers get, check and getManyByPlates, uses motorbayApi and can be a tool', () => {
	const d = new Motorbay().description;
	assert.equal(d.name, 'motorbay');
	assert.deepEqual(d.version, [1]);
	assert.equal(d.usableAsTool, true);
	assert.deepEqual(d.credentials, [{ name: 'motorbayApi', required: true }]);
	const op = d.properties.find((p) => p.name === 'operation');
	assert.deepEqual(op.options.map((o) => o.value).sort(), ['check', 'get', 'getManyByPlates']);
});

test('the credential sends the key as X-Api-Key, hides it, and tests with GET /v1/usage', () => {
	const c = new MotorbayApi();
	assert.equal(c.name, 'motorbayApi');
	const key = c.properties.find((p) => p.name === 'apiKey');
	assert.equal(key.typeOptions.password, true);
	const base = c.properties.find((p) => p.name === 'baseUrl');
	assert.equal(base.type, 'hidden', 'not a field anyone types an http:// address into');
	assert.equal(base.default, 'https://api.motorbay.app');
	assert.deepEqual(c.authenticate, {
		type: 'generic',
		properties: { headers: { 'X-Api-Key': '={{$credentials.apiKey}}' } },
	});
	assert.equal(c.test.request.url, '/v1/usage');
	assert.equal(c.test.request.baseURL, '={{$credentials.baseUrl}}');
});

// --- get ---------------------------------------------------------------

test('get: a plate is looked up with the key and the User-Agent, and the vehicle is the item', async () => {
	fresh();
	const ctx = ctxFor({ operation: 'get', plateOrVin: FOUND_PLATE, include: [] });
	const out = await run(ctx);
	assert.equal(api.requests.length, 1);
	const r = api.last();
	assert.equal(r.method, 'GET');
	assert.equal(r.path, `/v1/vehicles/lookup/${FOUND_PLATE}`);
	assert.deepEqual(r.query, {});
	assert.equal(r.key, VALID_KEY);
	assert.equal(r.userAgent, UA);
	assert.equal(out.length, 1);
	assert.deepEqual(out[0], [{ json: fx('lookup-plate.json'), pairedItem: { item: 0 } }]);
});

test('get: Include is sent as one comma list', async () => {
	fresh();
	await run(ctxFor({ operation: 'get', plateOrVin: FOUND_PLATE, include: ['engine', 'inspection'] }));
	assert.deepEqual(api.last().query, { include: 'engine,inspection' });
});

test('get: spaces around and inside are trimmed and encoded, and the API normalizes', async () => {
	fresh();
	const out = await run(ctxFor({ operation: 'get', plateOrVin: '  ab 12-345 ', include: [] }));
	assert.equal(api.last().path, '/v1/vehicles/lookup/ab%2012-345');
	assert.equal(out[0][0].json.vin, FOUND_VIN);
});

test('get: a VIN goes to the same lookup path', async () => {
	fresh();
	const out = await run(ctxFor({ operation: 'get', plateOrVin: FOUND_VIN, include: [] }));
	assert.equal(api.last().path, `/v1/vehicles/lookup/${FOUND_VIN}`);
	assert.equal(out[0][0].json.vin, FOUND_VIN);
});

for (const bad of ['AB1/2345', '..', '.', '', '   ', 'AB12345678901234567', '%2e%2e', 'AB12345?x=1', 'AB#1', 'AB\\12']) {
	test(`get and check: ${JSON.stringify(bad)} is refused before any request`, async () => {
		for (const operation of ['get', 'check']) {
			fresh();
			await assert.rejects(run(ctxFor({ operation, plateOrVin: bad, include: [] })), (e) => {
				assert.equal(e.name, 'NodeOperationError');
				assert.equal(e.message, INPUT_MESSAGE);
				return true;
			});
			assert.equal(api.requests.length, 0, operation);
		}
	});
}

test('get: not found is an error naming VehicleNotFound and 404', async () => {
	fresh();
	await assert.rejects(run(ctxFor({ operation: 'get', plateOrVin: 'ZZ99999', include: [] })), (e) => {
		// The code goes in the description: n8n rewrites any message that
		// contains ENOTFOUND, and VehicleNotFound does.
		assert.equal(e.name, 'NodeApiError');
		assert.equal(e.message, '[404] Vehicle not found');
		assert.equal(e.description, 'Motorbay code VehicleNotFound, request id 0HNTEST:00000001');
		assert.equal(String(e.httpCode), '404');
		return true;
	});
});

test('get: a 400 shows the API rule that was broken', async () => {
	fresh();
	api.override = { status: 400, body: fx('invalid-plate.json') };
	await assert.rejects(run(ctxFor({ operation: 'get', plateOrVin: 'AB12', include: [] })), (e) => {
		assert.equal(
			e.message,
			'[400] The request is not valid: plate must be 1 to 10 characters from A-Z, 0-9, Æ, Ø and Å. Case, spaces and hyphens are ignored.',
		);
		assert.match(e.description, /^Motorbay code ValidationFailed, request id /);
		return true;
	});
});

test('get: a wrong key is an error naming ApiKeyInvalid', async () => {
	fresh();
	const ctx = context({
		params: { operation: 'get', plateOrVin: FOUND_PLATE, include: [] },
		credentials: { apiKey: 'mbk_test_wrong', baseUrl: api.url },
	});
	await assert.rejects(run(ctx), (e) => {
		assert.equal(e.message, '[401] API key not valid');
		assert.match(e.description, /^Motorbay code ApiKeyInvalid/);
		return true;
	});
	assert.equal(api.last().key, 'mbk_test_wrong');
});

test('get: a 502 with no JSON body still gives a readable error', async () => {
	fresh();
	api.override = { status: 502, body: undefined, headers: { 'content-type': 'text/html' } };
	await assert.rejects(run(ctxFor({ operation: 'get', plateOrVin: FOUND_PLATE, include: [] })), (e) => {
		assert.equal(e.message, '[502] Motorbay API answered 502');
		assert.equal(e.description, 'Motorbay code HTTP502');
		return true;
	});
});

test('a Base URL that is not https is refused before any request, so the key never goes in clear', async () => {
	// .invalid never resolves (RFC 6761), so even a broken check sends
	// nothing anywhere.
	const BAD = [
		'http://api.motorbay.invalid',
		'http://localhost.invalid',
		'http://127.0.0.1.invalid',
		'ftp://api.motorbay.invalid',
		'api.motorbay.invalid',
	];
	for (const baseUrl of BAD) {
		fresh();
		const ctx = context({
			params: { operation: 'get', plateOrVin: FOUND_PLATE, include: [] },
			credentials: { apiKey: VALID_KEY, baseUrl },
		});
		await assert.rejects(run(ctx), (e) => {
			assert.equal(e.message, BASE_URL_MESSAGE, JSON.stringify(baseUrl));
			return true;
		});
		assert.equal(ctx.sent.length, 0, JSON.stringify(baseUrl));
	}
	// https, and http only to this machine (the tests' fake API).
	assert.equal(baseUrlOf('https://api.motorbay.app'), 'https://api.motorbay.app');
	assert.equal(baseUrlOf('https://api.motorbay.app//'), 'https://api.motorbay.app');
	assert.equal(baseUrlOf('http://127.0.0.1:5690'), 'http://127.0.0.1:5690');
	assert.equal(baseUrlOf('http://localhost:5690/'), 'http://localhost:5690');
	// No Base URL at all is the API's own.
	assert.equal(baseUrlOf(''), 'https://api.motorbay.app');
	assert.equal(baseUrlOf(undefined), 'https://api.motorbay.app');
	for (const bad of BAD) assert.equal(baseUrlOf(bad), null, JSON.stringify(bad));
});

test('continue on fail: a failed item becomes an error item and the next item still runs', async () => {
	fresh();
	const ctx = ctxFor(
		[
			{ operation: 'get', plateOrVin: 'ZZ99999', include: [] },
			{ operation: 'get', plateOrVin: 'AB1/2345', include: [] },
			{ operation: 'get', plateOrVin: FOUND_PLATE, include: [] },
		],
		{ items: [{ json: {} }, { json: {} }, { json: {} }], continueOnFail: true },
	);
	const out = await run(ctx);
	assert.equal(out[0].length, 3);
	assert.deepEqual(out[0][0], {
		json: { error: '[404] Vehicle not found', code: 'VehicleNotFound', status: 404 },
		pairedItem: { item: 0 },
	});
	assert.deepEqual(out[0][1], {
		json: { error: INPUT_MESSAGE, code: 'InputRefused', status: null },
		pairedItem: { item: 1 },
	});
	assert.equal(out[0][2].json.vin, FOUND_VIN);
	assert.deepEqual(out[0][2].pairedItem, { item: 2 });
	assert.equal(api.requests.length, 2);
});

// --- check -------------------------------------------------------------

test('check: a plate goes to /plate/{plate}/check and gets the flag summary', async () => {
	fresh();
	const out = await run(ctxFor({ operation: 'check', plateOrVin: FOUND_PLATE }));
	assert.equal(api.last().path, `/v1/vehicles/plate/${FOUND_PLATE}/check`);
	assert.equal(api.last().key, VALID_KEY);
	assert.equal(api.last().userAgent, UA);
	assert.deepEqual(out[0][0].json, {
		...fx('check-plate.json'),
		flagCount: 0,
		flagCodes: [],
		highestSeverity: 'none',
	});
});

test('check: a VIN goes to /vin/{vin}/check', async () => {
	fresh();
	await run(ctxFor({ operation: 'check', plateOrVin: FOUND_VIN.toLowerCase() }));
	assert.equal(api.last().path, `/v1/vehicles/vin/${FOUND_VIN.toLowerCase()}/check`);
});

test('check: the highest severity wins, and an unknown one is kept as sent', async () => {
	fresh();
	api.checkBody = {
		...fx('check-plate.json'),
		flags: [
			{ code: 'activeLeasing', severity: 'medium' },
			{ code: 'totalLoss', severity: 'high' },
			{ code: 'defect', severity: 'info' },
		],
	};
	let out = await run(ctxFor({ operation: 'check', plateOrVin: FOUND_PLATE }));
	assert.equal(out[0][0].json.flagCount, 3);
	assert.deepEqual(out[0][0].json.flagCodes, ['activeLeasing', 'totalLoss', 'defect']);
	assert.equal(out[0][0].json.highestSeverity, 'high');
	api.checkBody = { ...fx('check-plate.json'), flags: [{ code: 'future', severity: 'critical' }] };
	out = await run(ctxFor({ operation: 'check', plateOrVin: FOUND_PLATE }));
	assert.equal(out[0][0].json.highestSeverity, 'critical');
});

// --- getManyByPlates ---------------------------------------------------

test('getManyByPlates: one POST, one item per plate in order, found or not', async () => {
	fresh();
	const out = await run(
		ctxFor({ operation: 'getManyByPlates', plates: 'AB12345, zz 99-999\n\nnot a plate!' }),
	);
	assert.equal(api.requests.length, 1);
	const r = api.last();
	assert.equal(r.method, 'POST');
	assert.equal(r.path, '/v1/vehicles/plates');
	assert.deepEqual(r.body, { plates: ['AB12345', 'zz 99-999', 'not a plate!'] });
	assert.equal(r.key, VALID_KEY);
	assert.equal(r.userAgent, UA);
	assert.deepEqual(
		out[0].map((i) => [i.json.plate, i.json.found, i.json.error && i.json.error.code]),
		[
			['AB12345', true, undefined],
			['zz 99-999', false, 'VehicleNotFound'],
			['not a plate!', false, 'InvalidPlate'],
		],
	);
	for (const i of out[0]) assert.deepEqual(i.pairedItem, { item: 0 });
});

test('getManyByPlates: no plates, or more than 500, is refused before any request', async () => {
	for (const plates of ['', ' , \n ', Array.from({ length: 501 }, (_, n) => `AB${10000 + n}`).join(',')]) {
		fresh();
		await assert.rejects(run(ctxFor({ operation: 'getManyByPlates', plates })), (e) => {
			assert.equal(e.name, 'NodeOperationError');
			assert.match(e.message, /1 to 500 plates/);
			return true;
		});
		assert.equal(api.requests.length, 0);
	}
});

test('getManyByPlates: exactly 500 plates are sent', async () => {
	fresh();
	const plates = Array.from({ length: 500 }, (_, n) => `AB${10000 + n}`);
	const out = await run(ctxFor({ operation: 'getManyByPlates', plates: plates.join('\n') }));
	assert.equal(api.last().body.plates.length, 500);
	assert.equal(out[0].length, 500);
});
