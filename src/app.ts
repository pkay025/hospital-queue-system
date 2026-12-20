import express from "express";
import { errorHandler, notFoundHandler } from "./lib/http";
import { routes } from "./routes";

/** Builds the Express app (no listening), so tests can use it directly. */
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use(routes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
