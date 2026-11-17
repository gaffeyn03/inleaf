# Contributing

Use Node.js 22 or later. Run `npm ci`, `npm run build`, and `npm test`.

Keep source files in ordinary project folders. AI edits, ZIP imports and version restores must retain preview, confirmation, stale-file checks and recovery points. Do not add shell escape, cloud uploads or package installation to compilation without explicit user action.

Client code lives in `src/`; Host routes in `index.js`; filesystem, compilation and merge logic in `lib/`. Generated `client.js` and `web/` files belong in release packages, not source commits.

For bug reports, include OS, Node/DSH version, selected TeX engine and a minimal reproducible project. Remove private source text, credentials and personal paths from shared logs.

## README images

Keep the original screenshots in `docs/` and brand vectors in `assets/brand/`. The GitHub README uses images uploaded through GitHub's attachment picker because repository Raw image URLs currently return 404 in this account's publishing environment.

When updating screenshots, upload the current files as new attachments, replace their README URLs, and verify the rendered GitHub page. Do not replace working attachment URLs with repository-relative paths based only on a successful authenticated Contents API response.
