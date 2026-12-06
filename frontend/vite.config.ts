/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev-server proxy target; compose sets this to the backend service.
const apiTarget = process.env.API_PROXY_TARGET ?? "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
  build: {
    // The polyfill is an inline script, which the strict 'self' CSP would block.
    modulePreload: { polyfill: false },
  },
  server: {
    // Docker Desktop bind mounts on Windows/macOS don't deliver file events, so the containerised
    // dev server polls; on the host, native events work and polling stays off.
    watch: process.env.VITE_WATCH_POLL ? { usePolling: true, interval: 300 } : undefined,
    // Keep the browser's Host header so the backend's ALLOWED_HOSTS check sees localhost.
    proxy: { "/api": { target: apiTarget, changeOrigin: false } },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    globals: true,
    css: false,
    // The default (one worker per core but one) gives each test file its own jsdom process. On a
    // 2 performance-core, 16 GB laptop that alone takes most of the free memory and every core,
    // so any other load starves the workers and the slowest tests (about 2.5 s at rest) run past
    // their 5 s timeout. Half the cores finish as fast in practice (the extra workers only
    // contend) and leave headroom.
    maxWorkers: "50%",
  },
});
