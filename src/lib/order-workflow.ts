import { z } from "zod";
import type { OrderStatus } from "@/types/domain";

export const ALLOWED_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  Pending: ["Under Review", "Approved", "Rejected"],
  "New Order": ["Under Review", "Approved", "Rejected"],
  "Under Review": ["Approved", "Rejected"],
  Approved: ["Printing", "Rejected"],
  Printing: ["Completed"],
  Completed: [],
  Rejected: [],
};

export function validateStatusTransition(
  currentStatus: OrderStatus,
  nextStatus: OrderStatus
): { valid: boolean; statusCode?: number; error?: string } {
  if (currentStatus === nextStatus) {
    return {
      valid: false,
      statusCode: 409,
      error: `Order is already marked as "${nextStatus}".`,
    };
  }

  const allowed = ALLOWED_STATUS_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    return {
      valid: false,
      statusCode: 400,
      error: `Invalid status transition from "${currentStatus}" to "${nextStatus}".`,
    };
  }

  return { valid: true };
}

export const updateOrderStatusSchema = z
  .object({
    nextStatus: z.enum([
      "Under Review",
      "Approved",
      "Printing",
      "Completed",
      "Rejected",
    ]),
    rejectionReason: z
      .string()
      .trim()
      .max(300, "Rejection reason cannot exceed 300 characters")
      .optional()
      .default(""),
  })
  .superRefine((val, ctx) => {
    if (val.nextStatus === "Rejected" && val.rejectionReason.length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rejectionReason"],
        message: "Please provide a rejection reason (at least 3 characters).",
      });
    }
  });

export const updateOrderPaymentSchema = z.object({
  paymentMethod: z.enum(["Cash", "UPI"]),
});
