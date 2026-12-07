import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Unit tests cover the pure logic in lib/; anything needing a browser is checked by hand. */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts"],
  },
});
