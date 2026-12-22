import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../src/lib/db";
import { User } from "../src/models/User";

loadEnvConfig(process.cwd());

async function waitForHealth(port: number): Promise<Record<string, unknown>> {
  const url = `http://127.0.0.1:${port}/api/health`;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return (await res.json()) as Record<string, unknown>;
      }
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Server on port ${port} did not become healthy within 30s`);
}

interface StartedServer {
  child: ReturnType<typeof spawn>;
  logs: string[];
}

function startServerProcess(port: number): StartedServer {
  const logs: string[] = [];
  const child = spawn(
    process.execPath,
    ["dist-server/server/index.js", "--prod"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: String(port),
        NEXT_TELEMETRY_DISABLED: "1",
        NEXT_DIST_DIR: process.env.NEXT_DIST_DIR || ".next-verify",
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  child.stdout?.on("data", (d) => logs.push(String(d)));
  child.stderr?.on("data", (d) => logs.push(String(d)));
  return { child, logs };
}

async function stopServerProcess(srv: StartedServer) {
  if (!srv.child.killed) {
    srv.child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          srv.child.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve();
      }, 3000);
      srv.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

function assertNoCredentialsInText(text: string, label: string) {
  assert.ok(
    !text.includes("mongodb+srv://") && !text.includes("mongodb://"),
    `Credential/URI leak detected in ${label}`
  );
  const rawUri = process.env.MONGODB_URI || "";
  const schemeIdx = rawUri.indexOf("://");
  if (schemeIdx !== -1) {
    const after = rawUri.slice(schemeIdx + 3);
    const atIdx = after.lastIndexOf("@");
    if (atIdx !== -1) {
      const creds = after.slice(0, atIdx);
      const colonIdx = creds.indexOf(":");
      if (colonIdx !== -1) {
        const pw = creds.slice(colonIdx + 1);
        if (pw.length >= 4) {
          assert.ok(
            !text.includes(pw),
            `Database password leak detected in ${label}`
          );
        }
      }
    }
  }
}

async function main() {
  console.log("1. Validating and connecting to MongoDB Atlas (database: print_easy)...");
  await connectDB();

  const dbName = mongoose.connection.db?.databaseName;
  assert.equal(dbName, "print_easy", `Expected database name print_easy, got ${dbName}`);
  console.log(`   Connected to Atlas database: ${dbName}`);

  const testEmail = `atlas-verify-${Date.now()}@printeasy.test`;
  const testPassword = "AtlasVerify2026";
  let server1: StartedServer | null = null;
  let server2: StartedServer | null = null;

  try {
    console.log("2. Starting server instance #1 on port 3111 and checking /api/health...");
    server1 = startServerProcess(3111);
    const health1 = await waitForHealth(3111);
    assert.equal(health1.database, "connected");
    assertNoCredentialsInText(JSON.stringify(health1), "/api/health #1");
    console.log(`   /api/health -> database=${health1.database}, offlinePaymentOnly=${health1.offlinePaymentOnly}`);

    console.log("3. Testing owner registration against live Atlas...");
    const regRes = await fetch("http://127.0.0.1:3111/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Atlas Verification Owner",
        email: testEmail,
        password: testPassword,
      }),
    });
    assert.equal(regRes.status, 201, `Expected 201 from register, got ${regRes.status}`);
    const regJson = (await regRes.json()) as { user: { id: string; email: string } };
    assert.equal(regJson.user.email, testEmail);
    assert.equal("passwordHash" in regJson.user, false);

    // Verify saved in MongoDB Atlas with bcrypt hash
    const saved = await User.findOne({ email: testEmail }).select("+passwordHash");
    assert.ok(saved, "Registered owner must exist in MongoDB Atlas");
    assert.notEqual(saved.passwordHash, testPassword);
    assert.ok(saved.passwordHash.startsWith("$2a$") || saved.passwordHash.startsWith("$2b$"));
    console.log(`   Owner saved in Atlas print_easy.users (id=${saved._id.toString()}) with bcrypt passwordHash.`);

    console.log("4. Testing owner login & logout on instance #1...");
    const login1Res = await fetch("http://127.0.0.1:3111/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPassword }),
    });
    assert.equal(login1Res.status, 200);
    const setCookie1 = login1Res.headers.get("set-cookie");
    assert.ok(setCookie1?.includes("print_easy_session="), "Expected HTTP-only session cookie");
    const cookie1 = setCookie1.split(";")[0];

    const me1Res = await fetch("http://127.0.0.1:3111/api/auth/me", {
      headers: { cookie: cookie1 },
    });
    assert.equal(me1Res.status, 200);

    const logoutRes = await fetch("http://127.0.0.1:3111/api/auth/logout", {
      method: "POST",
      headers: { cookie: cookie1 },
    });
    assert.equal(logoutRes.status, 200);
    const logoutCookie = logoutRes.headers.get("set-cookie") || "";
    assert.ok(logoutCookie.includes("Max-Age=0"), "Expected cleared session cookie on logout");

    const postLogoutMe = await fetch("http://127.0.0.1:3111/api/auth/me");
    assert.equal(postLogoutMe.status, 401);
    console.log("   Login, protected /api/auth/me, and logout verified.");

    console.log("5. Restarting server (stopping #1, starting #2 on port 3112)...");
    await stopServerProcess(server1);
    assertNoCredentialsInText(server1.logs.join("\n"), "server1 logs");
    server1 = null;

    server2 = startServerProcess(3112);
    const health2 = await waitForHealth(3112);
    assert.equal(health2.database, "connected");
    assertNoCredentialsInText(JSON.stringify(health2), "/api/health #2");

    console.log("6. Testing login & /api/auth/me after restart to verify Atlas persistence...");
    const login2Res = await fetch("http://127.0.0.1:3112/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPassword }),
    });
    assert.equal(login2Res.status, 200, `Expected 200 from login after restart, got ${login2Res.status}`);
    const setCookie2 = login2Res.headers.get("set-cookie");
    assert.ok(setCookie2?.includes("print_easy_session="), "Expected HTTP-only session cookie");
    const cookie2 = setCookie2.split(";")[0];

    const me2Res = await fetch("http://127.0.0.1:3112/api/auth/me", {
      headers: { cookie: cookie2 },
    });
    assert.equal(me2Res.status, 200, `Expected 200 from /api/auth/me after restart, got ${me2Res.status}`);
    const me2Json = (await me2Res.json()) as { user: { email: string } };
    assert.equal(me2Json.user.email, testEmail);
    console.log("   Persistence verified across server restart! Zero credentials leaked in logs.");
  } finally {
    if (server1) {
      await stopServerProcess(server1);
      assertNoCredentialsInText(server1.logs.join("\n"), "server1 logs");
    }
    if (server2) {
      await stopServerProcess(server2);
      assertNoCredentialsInText(server2.logs.join("\n"), "server2 logs");
    }
    try {
      await User.deleteOne({ email: testEmail });
    } catch {
      // ignore cleanup error if never created
    }
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error("LIVE ATLAS VERIFICATION FAILED:");
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
