'use strict';
// Runs the built node (dist/) the way n8n runs it: a context with
// getNodeParameter, getCredentials, continueOnFail and
// helpers.httpRequestWithAuthentication. The request helper applies the
// credential's own `authenticate` block, so the X-Api-Key header the tests
// see is the one the credential definition produces, and sends the request
// to the fake API over HTTP. Like n8n, it throws on 4xx and 5xx unless the
// node asks for ignoreHttpStatusErrors.
const assert = require('node:assert/strict');
const path = require('node:path');

const DIST = path.join(__dirname, '..', 'dist');
const { MotorbayApi } = require(path.join(DIST, 'credentials', 'MotorbayApi.credentials.js'));
const { Motorbay } = require(path.join(DIST, 'nodes', 'Motorbay', 'Motorbay.node.js'));

// `={{$credentials.apiKey}}` -> credentials.apiKey. The only expression
// shape the credential uses.
function resolve(expr, credentials) {
	const m = /^=\{\{\s*\$credentials\.(\w+)\s*\}\}$/.exec(expr);
	return m ? credentials[m[1]] : expr;
}

function context({ params, items, credentials, continueOnFail = false }) {
	const cred = new MotorbayApi();
	const sent = [];
	return {
		sent,
		getInputData: () => items ?? [{ json: {} }],
		getNodeParameter(name, i, fallback) {
			const p = Array.isArray(params) ? params[i] : params;
			if (p && Object.prototype.hasOwnProperty.call(p, name)) return p[name];
			if (fallback !== undefined) return fallback;
			throw new Error(`Could not get parameter "${name}"`);
		},
		getNode: () => ({
			id: 'test-node',
			name: 'Motorbay',
			type: 'CUSTOM.motorbay',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		continueOnFail: () => continueOnFail,
		async getCredentials(type) {
			assert.equal(type, 'motorbayApi');
			return credentials;
		},
		helpers: {
			async httpRequestWithAuthentication(type, opts) {
				assert.equal(type, 'motorbayApi');
				const headers = { ...(opts.headers || {}) };
				for (const [k, v] of Object.entries(cred.authenticate.properties.headers || {})) {
					headers[k] = resolve(v, credentials);
				}
				const url = new URL((opts.baseURL || '') + opts.url);
				for (const [k, v] of Object.entries(opts.qs || {})) url.searchParams.set(k, String(v));
				let body;
				if (opts.body !== undefined) {
					body = JSON.stringify(opts.body);
					headers['Content-Type'] = headers['Content-Type'] || 'application/json';
				}
				sent.push({ method: opts.method || 'GET', url: url.href, headers, opts });
				const res = await fetch(url, { method: opts.method || 'GET', headers, body });
				const text = await res.text();
				let parsed = text;
				if (opts.json && text) {
					try {
						parsed = JSON.parse(text);
					} catch {
						parsed = text;
					}
				}
				if (res.status >= 400 && !opts.ignoreHttpStatusErrors) {
					const e = new Error(`Request failed with status code ${res.status}`);
					e.httpCode = String(res.status);
					e.response = { status: res.status, data: parsed, headers: Object.fromEntries(res.headers) };
					throw e;
				}
				if (opts.returnFullResponse) {
					return { statusCode: res.status, headers: Object.fromEntries(res.headers), body: parsed };
				}
				return parsed;
			},
		},
	};
}

async function run(ctx) {
	const node = new Motorbay();
	return node.execute.call(ctx);
}

module.exports = { context, run, Motorbay, MotorbayApi };
