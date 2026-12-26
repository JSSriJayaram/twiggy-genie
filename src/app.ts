// Builds the Express app without starting it, so tests can start it on any free port.
import express from "express";
import { fileURLToPath } from "node:url";
import { groqModel, type Model } from "./agent/model.js";
import { chatRoutes } from "./agent/routes.js";
import { authRoutes } from "./auth/routes.js";
import { commerceRoutes } from "./commerce/routes.js";
import { requireAuth } from "./auth/middleware.js";
import { errorHandler, sendError } from "./errors.js";
import { mcpRoute } from "./mcp/server.js";

// Tests pass a fake model, so they never call the real one.
export function createApp({ model = groqModel() }: { model?: Model | null } = {}) {
  const app = express();
  // Behind a hosting proxy, req.ip is the proxy's address. This many proxies are trusted to pass on the
  // real one, which the rate limits use. Leave it unset on your own machine.
  const proxies = Number(process.env.TRUST_PROXY_HOPS) || 0;
  if (proxies) app.set("trust proxy", proxies);
  app.use(express.json({ limit: "20kb" }));

  // The web app. The policy lets the page run only our own files, so injected text cannot run as code.
  app.use(
    express.static(fileURLToPath(new URL("../public", import.meta.url)), {
      setHeaders: (res) => {
        res.setHeader("content-security-policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        res.setHeader("x-content-type-options", "nosniff");
      },
    }),
  );

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "twiggy-genie" });
  });

  app.use("/api", authRoutes());
  app.use("/api", commerceRoutes());
  app.use("/api", chatRoutes(model));
  app.all("/mcp", requireAuth, mcpRoute());
  // New routers go here, above the two handlers below.

  app.use((_req, res) => sendError(res, 404, "NOT_FOUND", "No such route"));
  app.use(errorHandler);
  return app;
}
