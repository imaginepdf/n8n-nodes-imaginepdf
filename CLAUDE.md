# n8n-nodes-imaginepdf

n8n community-node integration for **ImaginePDF**. Sibling to `imaginepdf-zapier`
/ `imaginepdf-make` / `claude-imaginepdf` — same `X-API-Key` auth path, same v1
API, different host platform. User-facing brand is always **ImaginePDF**.

It is a thin caller: all rendering, credit accounting, and design logic live in
`pdfcanva-api`. This is a **TypeScript npm package** (credential class + node
class) compiled to `dist/` and published as `n8n-nodes-imaginepdf` (the
`n8n-nodes-` prefix + the `n8n-community-node-package` keyword are required for
n8n to recognize it — so the folder name matches the package name, not the
`imaginepdf-<platform>` convention).

## Layout

```
n8n-nodes-imaginepdf/
├── package.json                              # name n8n-nodes-imaginepdf, n8n{} block, @n8n/node-cli scripts
├── tsconfig.json                             # copied from the n8n-nodes-starter
├── eslint.config.mjs                         # re-exports @n8n/node-cli/eslint (required by strict lint)
├── credentials/ImaginePdfApi.credentials.ts  # API-key cred: properties + authenticate + test + icon
└── nodes/ImaginePdf/
    ├── ImaginePdf.node.ts                    # programmatic node: description + loadOptions + execute
    ├── imaginePdf.svg                         # light icon
    └── imaginePdf.dark.svg                    # dark icon
```

Built with the modern **`@n8n/node-cli`** (`n8n-node build` / `lint` / `dev`),
not the old tsc+gulp setup. The `n8n` block in `package.json` points at the
compiled `dist/**.js` files.

## How it talks to the API

- Base URL `https://api.imaginepdf.com/api/v1` (constant `BASE_URL` in the node;
  `baseURL` in the credential).
- Auth: the credential's `authenticate` (generic) injects
  `X-API-Key: ={{$credentials.apiKey}}` on authenticated requests; the workspace
  is resolved server-side. `test` hits `GET /designs?limit=1`.
- Envelope: every JSON response is `{ status, data, error:{code,message} }`. The
  node reads `res.data.*`; on `res.status === 'error'` it throws a `NodeApiError`
  with a friendly message from the local `ERROR_MESSAGES` map.

Endpoints used:
- `GET /designs` — list → `methods.loadOptions.getDesigns` (the design dropdown).
- `POST /designs/:id/generate` — sync; body `{ data: { <variableName>: value } }`;
  returns `{ downloadUrl, filename, expiresIn, status }`. 1 credit.

## Node design (programmatic, with binary output)

A **programmatic** node (`execute()`), not declarative `routing`, because the
two-step flow is clean in code:
1. `httpRequestWithAuthentication('imaginePdfApi', …)` → `POST /generate`.
2. `httpRequest({ url: downloadUrl, encoding: 'arraybuffer' })` (presigned → no
   auth) → `prepareBinaryData(Buffer, filename, 'application/pdf')`.

Output item = `{ json: {downloadUrl, filename, expiresIn, status}, binary: { [binaryPropertyName]: pdf } }`,
so the file drops into Drive / Gmail / Write-Binary-File nodes. Per-item loop
respects `continueOnFail()`.

## Field values (the `fieldValues` collection)

A `fixedCollection` with `multipleValues: true` of `{key, value}` rows, collapsed
into the `data` object. Keyed by the **variable name** bound in the design — same
contract the plugin / Zapier / Make / Pipedream use, and the shared service runs
it through `nestDynamicValues`
(`pdfcanva-api/src/services/generation/generationService.ts`). Image values must
be `uploads:<id>` / `assets:<id>` refs — never inline `data:` bytes.

## n8n community-lint gotchas (caught real issues — keep them green)

- Credential + node classes must declare an `icon`.
- Dynamic-options (`loadOptionsMethod`) fields must use n8n's **exact** standard
  description string (`Choose from the list, or specify an ID using an
  <a …>expression</a>`); custom copy is rejected.
- A `NodeApiError`/`NodeOperationError` thrown inside the item loop must include
  `{ itemIndex: i }`; don't reassign the caught `error` param; don't re-throw a
  raw error (construct a `NodeApiError`).
- `package.json` `author` must include a non-empty email.

## Roadmap (not built yet)

- `upload` operation — multipart `POST /uploads` (image field values need it).
- `loadOptions`/resourceLocator search + cursor paging beyond the first 100.
- Dynamic per-variable fields (resourceMapper, or `loadOptions` for field names).
- `batch` operation (`POST /batch` → poll `GET /batches/:id` → zip).

## Rules

- The `X-API-Key` auth path must stay stable across backend auth refactors — same
  rule as the plugin.
- Don't inline image data URIs; use `uploads:`/`assets:` refs.
- Don't auto-bump `version` in `package.json`; set it deliberately per release.
- `@n8n/node-cli` strictly peers a specific `eslint` (currently `9.29.0`) — keep
  the devDep pinned to what the installed CLI requires, or install breaks.
- The node `ERROR_MESSAGES` map and the `res.status === 'error'` check rely on the
  API envelope contract — keep in lockstep.

## Dev / test / publish

```bash
npm install
npm run lint     # n8n node linter (community-nodes rules)
npm run build    # compile + bundle icons to dist/
npm run dev      # run a local n8n with this node linked, for live testing
```

Publishing: `npm run release` (via `n8n-node release`) → npm with **provenance
attestation** (required for community nodes since 2026-05-01); submit for n8n
verification. Keep real keys out of git.
