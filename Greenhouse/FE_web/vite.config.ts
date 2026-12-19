import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // Nothing inlined: the server's content policy only allows files from itself.
  build: { assetsInlineLimit: 0, chunkSizeWarningLimit: 800 },
  test: { environment: "jsdom", include: ["test/**/*.test.{ts,tsx}"], setupFiles: ["test/setup.ts"],
    // Left out: the entry file and the 3D drawing, which need a real browser (scripts/check-browser.ts opens both).
    coverage: { include: ["src/**"], exclude: ["src/main.tsx", "src/components/scene.ts"], reporter: ["text-summary"], thresholds: { lines: 80 } } },
});
