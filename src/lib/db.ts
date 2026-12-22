import mongoose from "mongoose";

export class DatabaseConfigError extends Error {
  readonly code = "DB_CONFIG_ERROR";
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigError";
  }
}

export class DatabaseConnectionError extends Error {
  readonly code = "DB_CONNECTION_ERROR";
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConnectionError";
  }
}

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

declare global {
  var __mongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = globalThis.__mongooseCache ?? {
  conn: null,
  promise: null,
};
globalThis.__mongooseCache = cached;

export function validateMongoUri(uri?: string): string {
  const trimmed = uri?.trim();
  if (!trimmed) {
    throw new DatabaseConfigError(
      "MONGODB_URI is not configured. Please add your MongoDB Atlas connection string to .env.local."
    );
  }

  if (
    trimmed.includes("<username>") ||
    trimmed.includes("<password>") ||
    trimmed.includes("<cluster>")
  ) {
    throw new DatabaseConfigError(
      "MONGODB_URI still contains placeholder values (such as <cluster>, <username>, or <password>). Update .env.local with your real MongoDB Atlas cluster details."
    );
  }

  // Detect unencoded '@' in credentials (authority section before the first path '/')
  const schemeEnd = trimmed.indexOf("://");
  if (schemeEnd === -1) {
    throw new DatabaseConfigError(
      "MONGODB_URI must start with mongodb:// or mongodb+srv://."
    );
  }
  const afterScheme = trimmed.slice(schemeEnd + 3);
  const pathStart = afterScheme.indexOf("/");
  const authority =
    pathStart === -1 ? afterScheme : afterScheme.slice(0, pathStart);
  const atCount = (authority.match(/@/g) || []).length;
  if (atCount > 1) {
    throw new DatabaseConfigError(
      "MONGODB_URI appears to contain an unencoded '@' in the database password or username. URL-encode '@' as '%40'."
    );
  }

  return trimmed;
}

export async function connectDB(): Promise<typeof mongoose> {
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  const uri = validateMongoUri(process.env.MONGODB_URI);

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(uri, {
        dbName: process.env.MONGODB_DB_NAME?.trim() || "print_easy",
        bufferCommands: false,
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
      })
      .then((m) => m)
      .catch((err: unknown) => {
        cached.promise = null;
        const rawMsg =
          err instanceof Error ? err.message : "Unknown MongoDB error";
        const safeMsg = rawMsg.replace(
          /(mongodb(?:\+srv)?:\/\/)([^:@\s]+):([^@\s]+)@/gi,
          "$1***:***@"
        );
        throw new DatabaseConnectionError(
          `Failed to connect to MongoDB: ${safeMsg}`
        );
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

export async function disconnectDB(): Promise<void> {
  cached.conn = null;
  cached.promise = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export async function getDatabaseHealth(): Promise<{
  status: "connected" | "not_configured" | "error";
  detail: string;
}> {
  try {
    validateMongoUri(process.env.MONGODB_URI);
  } catch (err) {
    return {
      status: "not_configured",
      detail: err instanceof Error ? err.message : "Database not configured",
    };
  }

  try {
    await connectDB();
    return {
      status: "connected",
      detail: "MongoDB connection active",
    };
  } catch (err) {
    return {
      status: "error",
      detail:
        err instanceof Error ? err.message : "Unable to reach MongoDB Atlas",
    };
  }
}
