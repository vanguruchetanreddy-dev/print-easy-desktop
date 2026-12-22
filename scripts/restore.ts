import path from "path";
import { loadEnvConfig } from "@next/env";
import { restorePrintEasyBackup } from "../src/lib/backup-service";
import { disconnectDB } from "../src/lib/db";

loadEnvConfig(process.cwd());

async function main() {
  const backupDir = process.argv[2]?.trim();
  if (!backupDir) {
    console.error(
      "Usage: npm run backup:restore -- <path-to-print-easy-backup-folder> [--replace]"
    );
    process.exit(1);
  }
  const replaceExisting = process.argv.includes("--replace");

  const result = await restorePrintEasyBackup({
    backupDir: path.resolve(backupDir),
    replaceExisting,
  });

  console.log("Backup verified & restored cleanly:");
  console.log("  Counts:", JSON.stringify(result.restoredCounts));
  console.log(
    "  Printing->Uncertain safety transitions:",
    result.interruptedPrintJobsMarkedUncertain
  );
}

main()
  .catch((err) => {
    console.error("Restore failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB().catch(() => {}));
