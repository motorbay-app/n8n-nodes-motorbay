# n8n-nodes-motorbay

An [n8n](https://n8n.io) community node for the [Motorbay API](https://app.motorbay.app): look up Danish vehicles by plate or VIN, check a used vehicle for risk signals, and look up many plates at once, inside a workflow.

The data comes from Motorstyrelsen's public weekly extract of the Danish Motor Register (DMR) and is updated weekly. Motorbay is not affiliated with Motorstyrelsen, and the data is provided as-is. It holds no owner or keeper information.

**Status: not on npm yet.** Version 0.1.0 is built and tested here.

## Install

In n8n: **Settings**, **Community Nodes**, **Install**, then `@motorbay/n8n-nodes-motorbay`. Self-hosted n8n can install it from npm once it is published. n8n Cloud offers only community nodes n8n has verified.

## Credentials

Create an API key at [app.motorbay.app](https://app.motorbay.app), then in n8n add a **Motorbay API** credential with it. The key is sent in the `X-Api-Key` header. n8n tests the credential with `GET /v1/usage`, which counts nothing on your plan.

## Operations

| Operation | API call | Counts on your Motorbay plan |
| --- | --- | --- |
| Get | `GET /v1/vehicles/lookup/{plateOrVin}` | 1 per vehicle found |
| Check | `GET /v1/vehicles/plate/{plate}/check` or `/vin/{vin}/check` | 1 per vehicle found |
| Get Many by Plates | `POST /v1/vehicles/plates` (1 to 500) | 1 per distinct plate found |

- **Get** takes a plate (case, spaces and hyphens are ignored) or a 17-character VIN. Pick parts under *Include* (engine, inspection, check, ...) to get them in the same answer, still as one request.
- **Check** gives the API's check plus `flagCount`, `flagCodes` and `highestSeverity` (`high`, `medium`, `info` or `none`, or a newer severity as the API sent it), so an IF node needs no code. The API may add flag codes and severities: filter on `flagCount` or `highestSeverity` to catch every one.
- **Get Many by Plates** takes plates separated by commas or new lines, and gives one item per plate, in order, found or not. A plate that isn't found has `found: false` and an `error` with `VehicleNotFound` or `InvalidPlate`. Before any lookup, the API checks that your plan covers every distinct valid plate. If it doesn't, the whole call fails with the quota error and nothing is counted.
- **Plate or VIN** must be 1 to 17 letters (Æ, Ø and Å too), digits, spaces or hyphens. Anything else is refused before a request is sent.
- **Errors** show the API's own text, as `[404] Vehicle not found`, with the Motorbay code and request id in the details. With *Continue On Fail*, a failed item becomes `{ error, code, status }` and the next item still runs.

Every request identifies itself as `motorbay-n8n/<version>`.

## Develop

Node 22 or later.

```
npm ci
npm test               # build, then the node against a fake API built from real answers
npm run sabotage       # mutants of the node: every one must fail its test
bash test/e2e/run.sh   # the node in a real n8n (Docker), against the fake API
```

`test/fixtures` are real API answers for AB12345, the example plate in Motorbay's API docs (test/fixtures/README.md). `contract.json` is the checked copy of what the node uses from Motorbay's API contract: its endpoints, the include parts, the check severities and the batch limit. `test/contract.test.js` holds the node to it. After the API changes, refresh it from the API's public OpenAPI document:

```
curl -fsS -o /tmp/motorbay-openapi.json https://api.motorbay.app/openapi/v1.json
node scripts/sync-contract.mjs /tmp/motorbay-openapi.json
```

## Publishing

`.github/workflows/publish.yml` publishes when a version tag (`0.1.0`) is pushed from main. Its build job runs every check, packs the package with no token of any kind, and logs the tarball's sha256. Its publish job runs in the GitHub environment `npm`, waits for that environment's required reviewer, and then publishes exactly that tarball with an npm provenance statement through npm's trusted publishing, so no npm token exists. n8n asks for this for community nodes (the publish.yml template of `@n8n/node-cli`).

### Repository setup

All of it is free on a public repository:

- An environment named `npm`, with the maintainer as its required reviewer. npm's trusted publisher names it, so a tag push alone can't publish.
- A tag ruleset: only admins may create tags matching `[0-9]*`.
- `main` protected: changes through a pull request, the CI checks required, no force pushes.
- Actions: approval required for workflow runs from all outside collaborators.

### The first version

npm adds a trusted publisher only to a package that exists, so the maintainer publishes `0.1.0` once from their own npm login, with the tarball CI built:

1. Push the tag `0.1.0`. The build job checks, packs, logs the sha256 and uploads the tarball as the artifact `package`. Reject the publish job when it waits for review: there is no trusted publisher yet.
2. Download the artifact `package` and check the tarball's sha256 against the build job's log.
3. `npm publish motorbay-n8n-nodes-motorbay-0.1.0.tgz --access public`, with 2FA. A tarball publishes as it is, with no lifecycle script.
4. Check that `npm view @motorbay/n8n-nodes-motorbay@0.1.0 dist.integrity` is `sha512-` followed by the output of `openssl dgst -sha512 -binary motorbay-n8n-nodes-motorbay-0.1.0.tgz | base64 -w0`.

`0.1.0` has no provenance statement, so n8n can verify the node from `0.1.1` on.

### Later versions

When the next version is ready to tag, add the trusted publisher on npmjs.com: repository `motorbay-app/n8n-nodes-motorbay`, workflow `publish.yml`, environment `npm`, with `npm publish` allowed. A new trusted publisher expires unless a publish through it succeeds within 2 days, so tag the version the same day.

## License

MIT
