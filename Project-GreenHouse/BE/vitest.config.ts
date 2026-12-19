import { defineConfig } from "vitest/config";

// The broker tests have their own run and no coverage. Left out of the count: start-up and the real adapters,
// which only run against a real broker, clock and terminal.
export default defineConfig({
  test: { coverage: { include: ["src/**"], exclude: ["src/main.ts", "src/create-user.ts", "src/seams.ts"], reporter: ["text-summary"], thresholds: { lines: 80 } } },
});
