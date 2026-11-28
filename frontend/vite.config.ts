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
  },
});
