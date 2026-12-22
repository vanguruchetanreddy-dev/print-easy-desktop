import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

import {
  validateMongoUri,
  connectDB,
  disconnectDB,
  getDatabaseHealth,
} from "../src/lib/db";
import {
  AUTH_COOKIE_NAME,
  hashPassword,
  verifyPassword,
  signAuthToken,
  verifyAuthToken,
  generatePasswordResetToken,
  hashResetToken,
} from "../src/lib/auth";
import {
  checkRateLimit,
  resetRateLimitStoreForTests,
} from "../src/lib/rate-limit";
import { User } from "../src/models/User";
import { Shop } from "../src/models/Shop";
import { Order } from "../src/models/Order";
import { FileModel } from "../src/models/File";

import { GET as healthGET } from "../src/app/api/health/route";
import { POST as registerPOST } from "../src/app/api/auth/register/route";
import { POST as loginPOST } from "../src/app/api/auth/login/route";
import { POST as logoutPOST } from "../src/app/api/auth/logout/route";
import { GET as meGET } from "../src/app/api/auth/me/route";
import { POST as forgotPasswordPOST } from "../src/app/api/auth/forgot-password/route";
import { POST as resetPasswordPOST } from "../src/app/api/auth/reset-password/route";

let mongod: MongoMemoryServer | null = null;
const originalMongoUri = process.env.MONGODB_URI;
const originalJwtSecret = process.env.JWT_SECRET;

function extractSessionCookie(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, "Expected Set-Cookie header");
  const match = setCookieHeader.match(
    new RegExp(`${AUTH_COOKIE_NAME}=([^;]+)`)
  );
  assert.ok(match && match[1], "Expected print_easy_session cookie value");
  return `${AUTH_COOKIE_NAME}=${match[1]}`;
}

test.before(async () => {
  process.env.JWT_SECRET =
    "test-super-secret-jwt-key-with-more-than-32-characters-12345";
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("printeasy_test");
  globalThis.__mongooseCache = { conn: null, promise: null };
  await connectDB();
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
  }
  process.env.MONGODB_URI = originalMongoUri;
  process.env.JWT_SECRET = originalJwtSecret;
});

test("1. URI validation rejects placeholders, unencoded '@', and missing URI", () => {
  assert.throws(() => validateMongoUri(""), /not configured/i);
  assert.throws(
    () =>
      validateMongoUri(
        "mongodb+srv://user:pass@<cluster>.mongodb.net/printeasy"
      ),
    /placeholder/i
  );
  assert.throws(
    () =>
      validateMongoUri(
        "mongodb+srv://user:Pass@123@cluster0.abc.mongodb.net/printeasy"
      ),
    /unencoded '@'/i
  );
  const valid = validateMongoUri(
    "mongodb+srv://user:Pass%40123@cluster0.abc.mongodb.net/printeasy"
  );
  assert.ok(valid.startsWith("mongodb+srv://"));
});

test("2. Password hashing uses bcrypt and never matches plaintext directly", async () => {
  const plain = "XeroxShop2026!";
  const hash = await hashPassword(plain);
  assert.notEqual(hash, plain);
  assert.ok(hash.startsWith("$2a$") || hash.startsWith("$2b$"));
  assert.equal(await verifyPassword(plain, hash), true);
  assert.equal(await verifyPassword("WrongPass123", hash), false);
});

test("3. JWT signing & verification rejects tampered tokens", async () => {
  const token = await signAuthToken({
    userId: "507f1f77bcf86cd799439011",
    email: "owner@example.com",
    tokenVersion: 0,
  });
  const payload = await verifyAuthToken(token);
  assert.equal(payload.userId, "507f1f77bcf86cd799439011");
  assert.equal(payload.email, "owner@example.com");

  const tampered = token.slice(0, -4) + "abcd";
  await assert.rejects(() => verifyAuthToken(tampered));
});

test("4. Mongoose models (User, Shop, Order, FileModel) are registered cleanly", () => {
  assert.equal(User.modelName, "User");
  assert.equal(Shop.modelName, "Shop");
  assert.equal(Order.modelName, "Order");
  assert.equal(FileModel.modelName, "File");
});

test("5. Health endpoint reports connected database without leaking credentials", async () => {
  const health = await getDatabaseHealth();
  assert.equal(health.status, "connected");

  const res = await healthGET();
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.database, "connected");
  assert.equal(json.offlinePaymentOnly, true);
  assert.ok(!JSON.stringify(json).includes("mongodb://"));
});

test("6. Full auth flow: register, bcrypt check, protected /me, logout, login, forgot & reset password", async () => {
  resetRateLimitStoreForTests();
  const email = "ramesh.owner@printeasy.test";
  const initialPassword = "Password123";
  const updatedPassword = "NewPassword456";

  // Unauthenticated access to protected route must fail with 401
  const unauthMe = await meGET(
    new Request("http://localhost:3000/api/auth/me", { method: "GET" })
  );
  assert.equal(unauthMe.status, 401);

  // Weak password rejected with 400
  const weakReg = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Ramesh", email, password: "short" }),
    })
  );
  assert.equal(weakReg.status, 400);

  // Valid registration succeeds (201), sets HTTP-only cookie, hides passwordHash
  const regRes = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ramesh Kumar",
        email,
        password: initialPassword,
      }),
    })
  );
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.equal(regBody.user.email, email);
  assert.equal("passwordHash" in regBody.user, false);

  const setCookie = regRes.headers.get("set-cookie");
  assert.ok(setCookie?.toLowerCase().includes("httponly"));
  const cookieHeader = extractSessionCookie(setCookie);

  // Verify raw MongoDB document stores bcrypt hash, never plaintext
  const dbUser = await User.findOne({ email }).select("+passwordHash");
  assert.ok(dbUser);
  assert.notEqual(dbUser.passwordHash, initialPassword);
  assert.ok(
    dbUser.passwordHash.startsWith("$2a$12$") ||
      dbUser.passwordHash.startsWith("$2b$12$")
  );

  // Duplicate registration returns 409
  const dupRes = await registerPOST(
    new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ramesh Duplicate",
        email,
        password: initialPassword,
      }),
    })
  );
  assert.equal(dupRes.status, 409);

  // Protected route succeeds with HTTP-only session cookie
  const authMe = await meGET(
    new Request("http://localhost:3000/api/auth/me", {
      method: "GET",
      headers: { cookie: cookieHeader },
    })
  );
  assert.equal(authMe.status, 200);
  const meJson = await authMe.json();
  assert.equal(meJson.user.email, email);

  // Logout clears cookie
  const logoutRes = await logoutPOST(
    new Request("http://localhost:3000/api/auth/logout", { method: "POST" })
  );
  assert.equal(logoutRes.status, 200);
  const clearedCookie = logoutRes.headers.get("set-cookie") || "";
  assert.ok(clearedCookie.includes("Max-Age=0"));

  // Wrong password fails login (401)
  const badLogin = await loginPOST(
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "WrongPassword1" }),
    })
  );
  assert.equal(badLogin.status, 401);

  // Valid login succeeds (200) and issues cookie
  const goodLogin = await loginPOST(
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: initialPassword }),
    })
  );
  assert.equal(goodLogin.status, 200);
  const oldSessionCookie = extractSessionCookie(
    goodLogin.headers.get("set-cookie")
  );

  // Forgot password endpoint stores hashed token (never raw) and returns generic 200
  const forgotRes = await forgotPasswordPOST(
    new Request("http://localhost:3000/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    })
  );
  assert.equal(forgotRes.status, 200);
  const forgotJson = await forgotRes.json();
  assert.equal(forgotJson.success, true);

  // Issue a verifiable token via helper (simulating token sent via SMTP/console)
  const { rawToken, tokenHash, expiresAt } = generatePasswordResetToken();
  assert.notEqual(rawToken, tokenHash);
  assert.equal(hashResetToken(rawToken), tokenHash);
  await User.updateOne(
    { email },
    { resetPasswordTokenHash: tokenHash, resetPasswordExpiresAt: expiresAt }
  );

  // Reset password succeeds and invalidates old session tokens
  const resetRes = await resetPasswordPOST(
    new Request("http://localhost:3000/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: rawToken, newPassword: updatedPassword }),
    })
  );
  assert.equal(resetRes.status, 200);

  // Old session cookie is now rejected because tokenVersion incremented
  const staleMe = await meGET(
    new Request("http://localhost:3000/api/auth/me", {
      method: "GET",
      headers: { cookie: oldSessionCookie },
    })
  );
  assert.equal(staleMe.status, 401);

  // Old password no longer logs in
  const oldPwLogin = await loginPOST(
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: initialPassword }),
    })
  );
  assert.equal(oldPwLogin.status, 401);

  // New password logs in cleanly
  const newPwLogin = await loginPOST(
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: updatedPassword }),
    })
  );
  assert.equal(newPwLogin.status, 200);
});

test("7. Auth rate limiting enforces 429 Too Many Requests", async () => {
  resetRateLimitStoreForTests();
  const limitCheck = checkRateLimit("test-bucket", "1.2.3.4", {
    maxRequests: 2,
    windowMs: 60_000,
  });
  assert.equal(limitCheck.allowed, true);
  assert.equal(
    checkRateLimit("test-bucket", "1.2.3.4", { maxRequests: 2 }).allowed,
    true
  );
  const blocked = checkRateLimit("test-bucket", "1.2.3.4", { maxRequests: 2 });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);

  // Hit forgot-password route 6 times from same IP -> 6th returns 429
  let lastStatus = 0;
  for (let i = 0; i < 6; i++) {
    const res = await forgotPasswordPOST(
      new Request("http://localhost:3000/api/auth/forgot-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.55",
        },
        body: JSON.stringify({ email: "nobody@example.com" }),
      })
    );
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429);
});

test("8. Graceful 503 error handling when MONGODB_URI is misconfigured", async () => {
  const prev = process.env.MONGODB_URI;
  try {
    await disconnectDB();
    process.env.MONGODB_URI =
      "mongodb+srv://u:p@<cluster>.mongodb.net/printeasy";

    const res = await loginPOST(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "198.51.100.7",
        },
        body: JSON.stringify({
          email: "owner@example.com",
          password: "Password123",
        }),
      })
    );
    assert.equal(res.status, 503);
    const json = await res.json();
    assert.ok(json.error.includes("placeholder"));
    assert.ok(!json.error.includes("u:p"));
  } finally {
    process.env.MONGODB_URI = prev;
    await connectDB();
  }
});
