/// <reference types="vite/client" />

// Binary assets (sql.js's .wasm, the bundled notice-template.docx) are
// always imported with an explicit `?url` suffix, which vite/client.d.ts
// already types generically (`declare module '*?url'`) — inlined as base64
// data: URIs at build time (assetsInlineLimit is raised in vite.config.ts),
// never fetched over the network. No custom module declarations needed.
