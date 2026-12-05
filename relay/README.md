# Scryfix CORS relay

Stateless Cloudflare Worker that forwards GitHub's OAuth Device Flow calls
(`/login/device/code`, `/login/oauth/access_token`) and adds CORS headers, because github.com sends
none. No secret, no state.

It is not a general proxy. Only those two POST paths are served, only for the configured origin, and
the request body is rebuilt rather than forwarded: the OAuth App's client id, the scope
(`public_repo`) and the grant type are fixed in the Worker, and the only value taken from the caller
is the device code. Someone calling it directly (the `Origin` check only stops browsers) can start
or poll a Scryfix sign-in and nothing else.

## Deploy

1. Register a GitHub OAuth App (Settings → Developer settings), tick **Enable Device Flow**, note the
   client id.
2. In `wrangler.toml`, set `GITHUB_CLIENT_ID` to that client id and check `ALLOWED_ORIGIN`.
3. `cd relay && npx wrangler deploy`.
4. Recommended: add a rate-limiting rule for the Worker's route in the Cloudflare dashboard (a few
   dozen requests per minute per IP is plenty — one sign-in polls every 5 seconds). The Worker has no
   limit of its own.
5. Build the site with the relay's address set — without it the app falls back to the dev PAT form:

```
VITE_CORS_RELAY_URL=https://scryfix-cors-relay.<account>.workers.dev
```

Either as an environment variable of the build, or in `scryfix/.env.production.local`. The relay
origin is added to the production CSP `connect-src` automatically at build time.

## Tests

`scryfix/scripts/relay/worker.test.ts`, run with the rest of the suite (`pnpm test` in `scryfix/`).
