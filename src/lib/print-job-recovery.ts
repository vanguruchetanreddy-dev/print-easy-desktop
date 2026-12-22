import { connectDB } from "./db";
import { PrintJob } from "../models/PrintJob";

/**
 * Marks any orphaned print jobs left in "printing" state after an unexpected
 * shutdown/crash as "uncertain" so restart never corrupts queue state or
 * silently claims completion.
 */
export async function recoverInterruptedPrintJobs(): Promise<number> {
  if (!process.env.MONGODB_URI?.trim()) {
    return 0;
  }

  await connectDB();
  const res = await PrintJob.updateMany(
    { status: "printing" },
    {
      $set: {
        status: "uncertain",
        spoolerStatusText: "Interrupted During Restart",
        errorCode: "INTERRUPTED_ON_RESTART",
        errorMessage:
          "Application restarted while this job was actively printing. Check the printer output tray before confirming or retrying.",
      },
    }
  );
  return res.modifiedCount ?? 0;
}
