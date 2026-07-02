import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Vite emits `crossorigin` on the entry <script>/<link> tags by default.
// Under file:// the page's origin is "null", and Chrome refuses ANY
// crossorigin-flagged request from a null origin — even for a sibling file
// next to index.html — so the app fails to load at all unless this is
// stripped. Confirmed via a real file:// headless-browser check, not just
// reasoning about it: this produced a hard CORS failure in Chromium.
function stripCrossorigin(): Plugin {
  return {
    name: "strip-crossorigin-for-file-protocol",
    apply: "build",
    transformIndexHtml: (html) => html.replace(/\s+crossorigin(="[^"]*")?/g, ""),
  };
}

// Deeper issue found via the same real file:// check: Chrome refuses to
// load ANY <script type="module" src="..."> under file:// — module scripts
// always use CORS-mode fetch per the HTML spec, independent of the
// crossorigin attribute, and a null (file://) origin always fails that
// check. vite-plugin-singlefile inlines the built JS/CSS directly into
// index.html (no external src= at all), which sidesteps the restriction
// entirely since there's no separate network/file request to make.

// Offline, zero-server build: the output of `vite build` is opened directly
// via file:// (no dev server, no SSR). assetsInlineLimit is raised so the
// sql.js WASM binary and the bundled default notice docx get inlined as
// base64 data: URIs instead of emitted as separate files that would need
// fetch() — fetch() against local files is blocked by Chrome under file://.
export default defineConfig({
  // Relative base is required for file:// — Vite's default "/" resolves
  // asset paths against the filesystem root instead of the html file's
  // own directory when opened without a server.
  base: "./",
  plugins: [
    tanstackRouter({ target: "react", autoCodeSplitting: false }),
    react(),
    tailwindcss(),
    tsconfigPaths(),
    stripCrossorigin(),
    viteSingleFile(),
  ],
  build: {
    assetsInlineLimit: 5_000_000,
    modulePreload: false,
    cssCodeSplit: false,
  },
});
