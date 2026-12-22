import path from "path";
import { loadEnvConfig } from "@next/env";
import { createPrintEasyBackup } from "../src/lib/backup-service";
import { disconnectDB } from "../src/lib/db";

loadEnvConfig(process.cwd());

async function main() {
  const targetDir =
    process.argv[2]?.trim() ||
    path.resolve(process.cwd(), "storage", "backups");
  const shopId = process.argv[3]?.trim() || undefined;

  const { backupDir, manifest } = await createPrintEasyBackup({
    outputDir: targetDir,
    shopId,
  });

  console.log("Backup created cleanly (no credentials included):");
  console.log("  Path:", backupDir);
  console.log("  Counts:", JSON.stringify(manifest.counts));
}

main()
  .catch((err) => {
    console.error("Backup failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB().catch(() => {}));
