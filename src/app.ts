// Builds the Express app without starting it, so tests can start it on any free port.
import express from "express";
import { authRoutes } from "./auth/routes.js";
import { commerceRoutes } from "./commerce/routes.js";
import { requireAuth } from "./auth/middleware.js";
import { errorHandler, sendError } from "./errors.js";
import { mcpRoute } from "./mcp/server.js";

export function createApp() {
  const app = express();
  app.use(express.json({ limit: "20kb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "twiggy-genie" });
  });

  app.use("/api", authRoutes());
  app.use("/api", commerceRoutes());
  app.all("/mcp", requireAuth, mcpRoute());
  // New routers go here, above the two handlers below.

  app.use((_req, res) => sendError(res, 404, "NOT_FOUND", "No such route"));
  app.use(errorHandler);
  return app;
}
