// Sabotage for the Motorbay n8n node: each mutant breaks one rule in a
// copy of the repo, and `npm test` must then fail in the test named for
// it. Last, a no-op probe (a comment reworded) must pass.
//   node scripts/sabotage.mjs
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NODE = 'nodes/Motorbay/Motorbay.node.ts';
const SHARED = 'nodes/Motorbay/shared.ts';
const CRED = 'credentials/MotorbayApi.credentials.ts';

// [name, file, from, to, the test that must fail]
// Not here: dropping encodeURIComponent from the lookup path. The input
// shape lets only letters (Æ, Ø, Å too), digits, spaces and hyphens
// through, and the URL layer encodes spaces and Æ, Ø, Å the same way, so
// that mutant changes nothing a test can see. The encoding stays as a
// second guard.
const MUTANTS = [
	['a slash and a dot let through', SHARED, '/^[A-Za-z0-9ÆØÅæøå -]{1,17}$/', '/^[A-Za-z0-9ÆØÅæøå ./-]{1,17}$/', /is refused before any request/],
	['input not trimmed', NODE, "String(ctx.getNodeParameter('plateOrVin', i, '')).trim()", "String(ctx.getNodeParameter('plateOrVin', i, ''))", /trimmed and encoded/],
	['Include joined wrong', NODE, "include.join(',')", "include.join(';')", /Include is sent as one comma list/],
	['Include sent when empty', NODE, "include.length > 0 ? { include: include.join(',') } : {}", "{ include: include.join(',') }", /a plate is looked up with the key/],
	['User-Agent not ours', NODE, "'User-Agent': USER_AGENT ", "'X-Agent': USER_AGENT ", /a plate is looked up with the key/],
	['HTTP errors thrown raw by n8n', NODE, '\t\tignoreHttpStatusErrors: true,\n', '', /not found is an error naming VehicleNotFound/],
	['the API code back in the message', NODE, 'message: `[${res.statusCode}] ${text}`,', 'message: `[${res.statusCode}] ${text} (${code})`,', /not found is an error naming VehicleNotFound/],
	['check: a VIN sent as a plate', NODE, "isVin(value) ? 'vin' : 'plate'", "isVin(value) && false ? 'vin' : 'plate'", /a VIN goes to \/vin\/\{vin\}\/check/],
	['check: severity order wrong', SHARED, "['high', 'medium', 'info']", "['info', 'medium', 'high']", /the highest severity wins/],
	['check: unknown severity dropped', NODE, "severities.find((s) => s.length > 0) ??", '', /the highest severity wins/],
	['batch: 501 plates let through', NODE, 'plates.length > MAX_PLATES', 'plates.length > MAX_PLATES + 1', /no plates, or more than 500/],
	['batch: no plates let through', NODE, 'plates.length < 1 || ', '', /no plates, or more than 500/],
	['batch: pairedItem dropped', NODE, 'for (const r of results) out.push({ json: r, pairedItem: { item: i } });', 'for (const r of results) out.push({ json: r });', /one POST, one item per plate/],
	['continue on fail ignored', NODE, 'if (this.continueOnFail()) {', 'if (false) {', /continue on fail/],
	['continue on fail loses the code', NODE, 'code: e.motorbayCode ?? null', 'code: null', /continue on fail/],
	['credential: key in another header', CRED, "'X-Api-Key': '={{$credentials.apiKey}}'", "Authorization: '={{$credentials.apiKey}}'", /credential sends the key as X-Api-Key/],
	['credential: key not hidden', CRED, 'typeOptions: { password: true },', '', /credential sends the key as X-Api-Key/],
	['credential: test costs a lookup', CRED, "url: '/v1/usage'", "url: '/v1/vehicles/lookup/AB12345'", /credential sends the key as X-Api-Key/],
	['credential: Base URL a field again', CRED, "type: 'hidden',", "type: 'string',", /credential sends the key as X-Api-Key/],
	['Base URL not checked', NODE, '\tconst baseURL = baseUrlOf(baseUrl);\n\tif (baseURL === null) throw new NodeOperationError(ctx.getNode(), BASE_URL_MESSAGE);\n', "\tconst baseURL = String(baseUrl || 'https://api.motorbay.app').replace(/\\/+$/, '');\n\tvoid baseUrlOf;\n\tvoid BASE_URL_MESSAGE;\n", /Base URL that is not https is refused/],
	['Base URL: http allowed anywhere', SHARED, "const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';", 'const local = true;', /Base URL that is not https is refused/],
	['Base URL: localhost matched as a prefix', SHARED, "url.hostname === '127.0.0.1' || url.hostname === 'localhost'", "url.hostname.startsWith('127.0.0.1') || url.hostname.startsWith('localhost')", /Base URL that is not https is refused/],
	['contract: an endpoint not in it', CRED, "url: '/v1/usage'", "url: '/v1/account/usage'", /every API path in the node and its credential is in contract.json/],
	['contract: an include part dropped', SHARED, "\t{ name: 'History', value: 'history' },\n", '', /Include offers exactly the lookup include parts/],
	['contract: a severity unknown', SHARED, "SEVERITY_ORDER = ['high', 'medium', 'info']", "SEVERITY_ORDER = ['high', 'medium']", /the check summary knows every severity/],
	['contract: batch limit drifts', SHARED, 'export const MAX_PLATES = 500;', 'export const MAX_PLATES = 400;', /many plates takes the API batch limit/],
	['contract: User-Agent version stale', SHARED, "export const VERSION = '0.1.1';", "export const VERSION = '0.1.0';", /the User-Agent carries the package version/],
	['package: the build cache shipped', 'package.json', ',\n\t\t"!dist/tsconfig.tsbuildinfo"', '', /the package holds the built node without tsconfig.tsbuildinfo/],
	['package: dist left out', 'package.json', '\t\t"dist",\n', '', /the package holds the built node without tsconfig.tsbuildinfo/],
];
const PROBE = ['no-op probe', NODE, '// One request to the Motorbay API with the credential', '// A request to the Motorbay API with the credential'];

function run(file, from, to) {
	const src = readFileSync(join(ROOT, file), 'utf8');
	if (src.split(from).length !== 2) throw new Error(`anchor not found once in ${file}: ${from}`);
	const dir = mkdtempSync(join(tmpdir(), 'n8n-sab-'));
	for (const p of ['package.json', 'tsconfig.json', 'contract.json', 'nodes', 'credentials', 'test', 'LICENSE', 'README.md']) {
		cpSync(join(ROOT, p), join(dir, p), { recursive: true });
	}
	symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
	writeFileSync(join(dir, file), src.replace(from, to));
	// The same two steps as `npm test`: build dist, then the tests.
	const b = spawnSync(join(dir, 'node_modules', '.bin', 'n8n-node'), ['build'], { cwd: dir, encoding: 'utf8', timeout: 300000 });
	const built = b.status === 0;
	const tests = readdirSync(join(dir, 'test'))
		.filter((f) => f.endsWith('.test.js'))
		.map((f) => join('test', f));
	const r = built
		? spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...tests], { cwd: dir, encoding: 'utf8', timeout: 300000 })
		: { status: 1, stdout: '' };
	rmSync(dir, { recursive: true, force: true });
	const failed = [...(r.stdout || '').matchAll(/^not ok \d+ - (.+)$/gm)].map((x) => x[1]);
	return { status: r.status, failed, built };
}

let caught = 0;
for (const [name, file, from, to, want] of MUTANTS) {
	const { failed, built } = run(file, from, to);
	const hit = built && failed.some((f) => want.test(f));
	if (hit) caught++;
	console.log(`${hit ? 'CAUGHT' : 'MISSED'}  ${name}${built ? '' : '  (did not build)'}${failed.length ? `  (failed: ${failed.join(' | ')})` : ''}`);
}
const probe = run(PROBE[1], PROBE[2], PROBE[3]);
const probeOk = probe.status === 0 && probe.failed.length === 0;
console.log(`${probeOk ? 'PASS' : 'FAIL'}  ${PROBE[0]}`);
console.log(`${caught} of ${MUTANTS.length} caught`);
process.exit(caught === MUTANTS.length && probeOk ? 0 : 1);
