import { QueryClient } from "@tanstack/react-query";
import { createRouter, createHashHistory } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const queryClient = new QueryClient();

// Hash-based history is required here: this app is opened directly via
// file:///path/to/index.html (no server), so the real pathname is the
// file's location on disk, not "/". Browser (pathname-based) history can
// never match route "/" against that and always 404s — confirmed via a
// real file:// headless-browser check. Hash history only looks at the
// #fragment, which is independent of where the file lives on disk.
export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreloadStaleTime: 0,
  history: createHashHistory(),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
