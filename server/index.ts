import http from "http";
import express from "express";
import next from "next";
import { loadEnvConfig } from "@next/env";
import { initSocketIO } from "./socket";
import { createOrderUploadRouter } from "./upload-router";
import { startRetentionCleanupScheduler } from "../src/lib/retention";
import { recoverInterruptedPrintJobs } from "../src/lib/print-job-recovery";
import { disconnectDB } from "../src/lib/db";

const isPackaged = process.env.PRINT_EASY_PACKAGED === "1";
const appDir = process.env.PRINT_EASY_APP_DIR?.trim() || process.cwd();

if (!isPackaged) {
  loadEnvConfig(appDir);
}

const isProd =
  process.env.NODE_ENV === "production" ||
  process.argv.includes("--prod") ||
  isPackaged;
const port = parseInt(process.env.PORT || "3000", 10);
const explicitHost = process.env.HOST?.trim();

const app = next({
  dev: !isProd,
  dir: appDir,
  hostname: explicitHost || "localhost",
  port,
});
const handle = app.getRequestHandler();

async function startServer() {
  await app.prepare();

  const expressApp = express();
  const httpServer = http.createServer(expressApp);

  initSocketIO(httpServer);
  expressApp.use(createOrderUploadRouter());
  startRetentionCleanupScheduler();

  // Crash recovery: transition any orphaned "printing" jobs safely to "uncertain"
  if (process.env.MONGODB_URI?.trim()) {
    recoverInterruptedPrintJobs()
      .then((count) => {
        if (count > 0) {
          console.log(
            `> Recovered ${count} interrupted print job(s) to "uncertain" state.`
          );
        }
      })
      .catch((err) => {
        console.warn(
          "> Print job startup recovery deferred (MongoDB unavailable):",
          err instanceof Error ? err.message : "Connection pending"
        );
      });
  }

  expressApp.use((req, res) => {
    return handle(req, res);
  });

  httpServer.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(
        `Port ${port} is already in use by another process. Close the other application or change the Print Easy port setting.`
      );
    } else {
      console.error("Print Easy HTTP server error:", err.message);
    }
    process.exit(1);
  });

  const shutdown = async () => {
    httpServer.close(async () => {
      await disconnectDB().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  const onListening = () => {
    const displayHost =
      !explicitHost || explicitHost === "0.0.0.0" ? "localhost" : explicitHost;
    console.log(
      `> Print Easy server ready on http://${displayHost}:${port} (${isProd ? "production" : "development"})`
    );
  };

  if (explicitHost) {
    httpServer.listen(port, explicitHost, onListening);
  } else {
    httpServer.listen(port, onListening);
  }
}

startServer().catch((err) => {
  console.error(
    "Failed to start Print Easy server:",
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});
