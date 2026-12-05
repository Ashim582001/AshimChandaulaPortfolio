# Admin setup (Stages 3–4)

The admin supports GitHub sign-in, protected content reads, in-tab editing, file previews, validation, JSON export, and an atomic GitHub publish flow for content and selected uploads. Publishing requires the Worker secrets below.

## GitHub OAuth app

Create a GitHub OAuth App for the portfolio. Use the live homepage URL:

`https://ashimchandaulaportfolio.ashimchandaula.workers.dev/`

Set its Authorization callback URL to:

`https://ashimchandaulaportfolio.ashimchandaula.workers.dev/auth/callback`

The Worker asks only for `read:user`; repository writes use a separate server-side fine-grained token. It reads the numeric `id` from GitHub's authenticated `/user` response and compares it to `GITHUB_ALLOWED_USER_ID`; the submitted username is not used for authorization. The OAuth state cookie and PKCE S256 verifier protect the callback. The access token is discarded after identity verification and is never returned to the browser.

To find the account ID, request the public GitHub user record for `Ashim582001` and copy its numeric `id` value. Store that number as a Worker secret. Do not use the login string as the allowlist.

For local OAuth testing, create a separate development OAuth App with callback `http://localhost:8787/auth/callback`. GitHub OAuth Apps support one configured callback URL; do not replace the production callback with localhost. Keep the development client credentials only in the ignored local `.dev.vars` file.

## Worker secrets

Create a random session key locally (for example, with Node's `crypto.randomBytes(48).toString('base64url')`) and set these values for the existing Worker. Wrangler prompts for each secret; no value belongs in the repository or browser code.

```powershell
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put GITHUB_ALLOWED_USER_ID
npx wrangler secret put SESSION_SECRET
npx wrangler secret put GITHUB_TOKEN
```

`APP_ORIGIN`, `GITHUB_REPO_OWNER`, `GITHUB_REPO_NAME`, and `GITHUB_BRANCH` are non-secret values in `wrangler.jsonc`. The `GITHUB_TOKEN` must be a fine-grained personal access token restricted to `Ashim582001/AshimChandaulaPortfolio` with **Contents: Read and write** permission only. The token is read only by the Worker and is never returned to the browser. Do not use the OAuth access token for repository writes. A local `.dev.vars` file can override `APP_ORIGIN` with `http://localhost:8787` when using a separate local OAuth App. Start local development with `npx wrangler dev --local --ip 127.0.0.1 --port 8787` and visit `http://localhost:8787/admin`.

Setting or changing a production Worker secret publishes a new Worker version in Cloudflare. The user must perform these setup commands in their Cloudflare environment when ready; this implementation did not set secrets or deploy.

## Current limitations

- Draft edits and selected files are held in the current browser tab until publishing succeeds. The JSON export does not contain selected image binaries.
- `POST /api/admin/publish` checks the authenticated session, origin, CSRF token, content schema, upload manifest, file size/type/signature, and GitHub branch head. It writes `portfolio-content.json` and selected files through the Git Data API, then advances the configured branch once with a non-force update. Unused files under `assets/uploads/` are removed from that commit when the repository tree is complete and safe to inspect.
- The GitHub commit starts the existing Cloudflare Workers Builds integration when that integration watches `main`. The Worker returns the commit link and explains that deployment completion is not verified there; confirm the deployment in Cloudflare after configuring the token. No OAuth or GitHub write credentials were available for live authentication or publication tests.
- OAuth can only be tested end-to-end once the OAuth App callback and Worker secrets are configured. No secrets are present in this repository. A local repo-scoped token may be placed in the ignored `.dev.vars` file for isolated tests, but never commit that file or paste credentials into chat.
