'use strict';
// Checks one real n8n run of test/e2e/workflow.json (see run.sh): what
// each Motorbay node output, and every request the fake API saw.
//   node test/e2e/check.js RUN_OUTPUT REQUESTS_JSONL
const fs = require('node:fs');
const assert = require('node:assert/strict');

const [runFile, reqFile] = process.argv.slice(2);
const raw = fs.readFileSync(runFile, 'utf8');
// n8n logs a few lines first. The run data starts at the first line
// that is only an opening brace.
const start = raw.search(/^\{$/m);
assert.ok(start >= 0, `no JSON in n8n's output:\n${raw.slice(0, 2000)}`);
const run = JSON.parse(raw.slice(start));
const runData = (run.data || run).resultData.runData;
const out = (name) => {
	assert.ok(runData[name], `node ${name} did not run`);
	assert.equal(runData[name][0].error, undefined, `${name} failed: ${JSON.stringify(runData[name][0].error)}`);
	return runData[name][0].data.main[0].map((i) => i.json);
};
const requests = fs
	.readFileSync(reqFile, 'utf8')
	.split('\n')
	.filter(Boolean)
	.map((l) => JSON.parse(l));

const KEY = 'mbk_test_n8n_valid_key_0001';
const UA = `motorbay-n8n/${require('../../package.json').version}`;
const INPUT_MESSAGE =
	'Plate or VIN must be 1 to 17 letters (Æ, Ø and Å too), digits, spaces or hyphens. Nothing was sent to Motorbay.';
let checks = 0;
const ok = (what, fn) => {
	fn();
	checks++;
	console.log(`ok  ${what}`);
};

ok('Get: the vehicle, with Include sent as one comma list', () => {
	const [v, ...rest] = out('Get');
	assert.equal(rest.length, 0);
	assert.equal(v.registrationNumber, 'AB12345');
	assert.equal(v.vin, 'WMB00000000000001');
	const r = requests.find((x) => x.path === '/v1/vehicles/lookup/AB12345');
	assert.ok(r, 'no lookup request');
	assert.deepEqual(r.query, { include: 'engine,inspection' });
});

ok('Check: a VIN goes to /vin/{vin}/check, with the flag summary', () => {
	const [c] = out('Check');
	assert.equal(c.flagCount, 0);
	assert.deepEqual(c.flagCodes, []);
	assert.equal(c.highestSeverity, 'none');
	assert.ok(requests.some((x) => x.path === '/v1/vehicles/vin/WMB00000000000001/check'));
});

ok('Many: one POST, one item per plate in order, found or not', () => {
	const items = out('Many');
	assert.deepEqual(
		items.map((i) => [i.plate, i.found, i.error && i.error.code]),
		[
			['AB12345', true, undefined],
			['zz 99-999', false, 'VehicleNotFound'],
			['not a plate!', false, 'InvalidPlate'],
		],
	);
	const posts = requests.filter((x) => x.method === 'POST' && x.path === '/v1/vehicles/plates');
	assert.equal(posts.length, 1);
	assert.deepEqual(posts[0].body, { plates: ['AB12345', 'zz 99-999', 'not a plate!'] });
});

ok('Refused: AB1/2345 never reaches the API, and n8n carries on', () => {
	assert.deepEqual(out('Refused'), [{ error: INPUT_MESSAGE, code: 'InputRefused', status: null }]);
	assert.equal(
		requests.filter((x) => /AB1(%2F|\/)2345/i.test(x.path)).length,
		0,
		`a request for the refused input: ${JSON.stringify(requests)}`,
	);
});

ok('NotFound: the API text, code and status, and n8n carries on', () => {
	assert.deepEqual(out('NotFound'), [{ error: '[404] Vehicle not found', code: 'VehicleNotFound', status: 404 }]);
});

ok('every request: exactly 4, each with the key in X-Api-Key and our User-Agent', () => {
	assert.equal(requests.length, 4, JSON.stringify(requests.map((x) => `${x.method} ${x.path}`)));
	for (const r of requests) {
		assert.equal(r.key, KEY);
		assert.equal(r.userAgent, UA);
	}
});

console.log(`${checks} of 6 checks passed in n8n ${run.data ? '' : '(raw) '}`.trim());
