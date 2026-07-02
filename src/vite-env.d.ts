/// <reference types="vite/client" />

// Vite's built-in asset typings (node_modules/vite/client.d.ts) don't cover
// .docx — imported as a build-time-inlined base64 data: URI string (see
// the notice-template import), never fetched over the network. The sql.js
// .wasm binary is imported via the already-typed `?url` suffix instead
// (see src/lib/localdb/db.ts) since Vite 7 intercepts plain .wasm imports
// for its own ESM-wasm-integration handling.
declare module "*.docx" {
  const src: string;
  export default src;
}
