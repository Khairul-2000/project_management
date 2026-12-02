import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sheetsApiMiddleware } from "./server/sheetsApiMiddleware.js";
import { startAutoSync } from "./server/googleSheets.js";
import { authApiMiddleware } from "./server/authApiMiddleware.js";
import { projectsApiMiddleware } from "./server/projectsApiMiddleware.js";
import { clientProjectsApiMiddleware } from "./server/clientProjectsApiMiddleware.js";
import { agentApiMiddleware } from "./server/agentApiMiddleware.js";
import { deliveryMessageApiMiddleware } from "./server/deliveryMessageApiMiddleware.js";
import { maintenanceApiMiddleware } from "./server/maintenanceApiMiddleware.js";
import { issuesApiMiddleware } from "./server/issuesApiMiddleware.js";
import { getRequestUser } from "./server/authApiMiddleware.js";
import { sendJson } from "./server/httpHelpers.js";

function blockPublicProjectsJson(req, res, next) {
  const path = (req.url || "").split("?")[0];
  if (path === "/data/projects.json") {
    // Force clients through /api/projects (auth + ACL)
    if (!getRequestUser(req)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    sendJson(res, 403, { error: "Use /api/projects" });
    return;
  }
  next();
}

function apiPlugin() {
  return {
    name: "delivery-ops-api",
    configureServer(server) {
      startAutoSync();
      server.middlewares.use(authApiMiddleware);
      server.middlewares.use(sheetsApiMiddleware);
      server.middlewares.use(projectsApiMiddleware);
      server.middlewares.use(clientProjectsApiMiddleware);
      server.middlewares.use(agentApiMiddleware);
      server.middlewares.use(deliveryMessageApiMiddleware);
      server.middlewares.use(maintenanceApiMiddleware);
      server.middlewares.use(issuesApiMiddleware);
      server.middlewares.use(blockPublicProjectsJson);
    },
    configurePreviewServer(server) {
      startAutoSync();
      server.middlewares.use(authApiMiddleware);
      server.middlewares.use(sheetsApiMiddleware);
      server.middlewares.use(projectsApiMiddleware);
      server.middlewares.use(clientProjectsApiMiddleware);
      server.middlewares.use(agentApiMiddleware);
      server.middlewares.use(deliveryMessageApiMiddleware);
      server.middlewares.use(maintenanceApiMiddleware);
      server.middlewares.use(issuesApiMiddleware);
      server.middlewares.use(blockPublicProjectsJson);
    },
  };
}

export default defineConfig({
  plugins: [react(), apiPlugin()],

  server: {
    host: true,
    port: 8079,
  },

  preview: {
    host: true,
    port: 8079,
  },
});
