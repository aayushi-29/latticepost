# LatticePost browser demo

A static page that runs the whole post-quantum flow in the browser with three simulated users
(Alice, Bob, Eve): key creation, TOFU pinning, encrypt + sign, verify + decrypt, tampering and
forgery detection, and forward secrecy after deleting a prekey. No mail is sent; there is no backend.

`pqmail.js` is `packages/pqmail-core/src` bundled with esbuild (noble libraries left as imports).
Rebuild it with:

    npx esbuild ../packages/pqmail-core/src/index.ts --bundle --format=esm --target=es2022 --external:@noble/* --outfile=pqmail.js

Deployed on Vercel (project latticepost-demo) with Vercel Authentication on all deployments:
build command `sha256sum -c checksums.txt && npm run build`, output directory `public`.
