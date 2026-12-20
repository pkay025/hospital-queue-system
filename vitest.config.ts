import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) process.loadEnvFile(".env");

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error("Set TEST_DATABASE_URL in .env to a separate database; the tests wipe all its data.");
}

export default defineConfig({
  test: {
    env: { DATABASE_URL: testUrl },
    fileParallelism: false,
  },
});
