# Scryfix CORS relay

Stateless Cloudflare Worker that forwards GitHub's OAuth Device Flow calls
(`/login/device/code`, `/login/oauth/access_token`) and adds CORS headers, because github.com sends
none. No secret, no state.

It is not a general proxy. Only those two POST paths are served, only for the configured origin, and
the request body is rebuilt rather than forwarded: the OAuth App's client id, the scope
(`public_repo`) and the grant type are fixed in the Worker, and the only value taken from the caller
is the device code. Someone calling it directly (the `Origin` check only stops browsers) can start
or poll a Scryfix sign-in and nothing else.

Live at `https://scryfix-cors-relay.axel-catoire.workers.dev`. After a change to this folder, redeploy by
hand with step 3 below — nothing does it automatically.

## Deploy

A free Cloudflare account is enough (100,000 requests a day; a sign-in uses about ten).

1. Register a GitHub OAuth App (Settings → Developer settings → OAuth Apps → New OAuth App), tick
   **Enable Device Flow**, note the client id. Homepage and callback URL can both be the site's
   address — Device Flow never uses the callback. No client secret is needed.
2. In `wrangler.toml`, set `GITHUB_CLIENT_ID` to that client id and check `ALLOWED_ORIGIN`. Commit it:
   the client id is public.
3. `cd relay && npx wrangler@latest deploy` — the first run opens a browser to sign in to Cloudflare,
   and prints the Worker's address (`https://scryfix-cors-relay.<account>.workers.dev`).
4. Give that address to the site's build: in the GitHub repository, Settings → Secrets and variables
   → Actions → **Variables**, add `CORS_RELAY_URL` with the address (no trailing slash). `deploy.yml`
   passes it to the build as `VITE_CORS_RELAY_URL`; without it the app keeps the dev PAT form.
5. Re-run the "Deploy to GitHub Pages" workflow (Actions → Run workflow). The relay origin is added
   to the production CSP `connect-src` automatically at build time.

For a local production build, put `VITE_CORS_RELAY_URL=…` in `scryfix/.env.production.local` instead.

## Rate limit

The `[[ratelimits]]` block in `wrangler.toml` caps forwarded calls at 30 a minute per IP address
(Cloudflare's Workers rate-limiting binding — counted per location and approximate). Over the limit
the relay answers 429, which the app treats as a passing failure and retries. If a deployment
refuses the block, remove it: the Worker then runs without a limit of its own.

## Tests

`scryfix/scripts/relay/worker.test.ts`, run with the rest of the suite (`pnpm test` in `scryfix/`).
