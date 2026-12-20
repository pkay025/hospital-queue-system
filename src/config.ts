import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name} (see .env.example)`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required("DATABASE_URL"),
  /** Used for wait estimates until a service has completed tickets to average over */
  defaultServiceMinutes: Number(process.env.DEFAULT_SERVICE_MINUTES ?? 5),
};
