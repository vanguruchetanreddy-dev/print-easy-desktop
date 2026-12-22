import type { IOrder } from "@/models/Order";
import type { ColorMode, PaperSize, SideMode } from "@/types/domain";

export interface SerializedOwnerOrderItem {
  fileId: string;
  originalFilename: string;
  fileType: string;
  fileSize: number;
  pageCount: number;
  pageCountEstimated: boolean;
  copies: number;
  colorMode: ColorMode;
  sideMode: SideMode;
  paperSize: PaperSize;
  pageRange: string;
  finishing: "none" | "spiralBinding" | "laminationA4";
  estimatedCost: number;
}

export interface SerializedOwnerOrder {
  id: string;
  orderId: string;
  shopId: string;
  customerName: string;
  customerPhone: string;
  specialInstructions: string;
  documentCount: number;
  numberOfPages: number;
  numberOfCopies: number;
  totalAmount: number;
  orderStatus: string;
  rejectionReason: string;
  paymentStatus: string;
  paymentMethod: "Cash" | "UPI" | null;
  paidAt: string | null;
  items: SerializedOwnerOrderItem[];
  statusHistory: Array<{
    status: string;
    timestamp: string;
    note: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export function serializeOwnerOrder(order: {
  _id: unknown;
  orderId: string;
  shopId: string;
  customerName?: string;
  customerPhone?: string;
  specialInstructions?: string;
  files?: unknown[];
  items?: IOrder["items"];
  printingPreferences?: IOrder["printingPreferences"];
  numberOfPages: number;
  numberOfCopies: number;
  totalAmount: number;
  orderStatus: string;
  rejectionReason?: string;
  paymentStatus: string;
  paymentMethod?: "Cash" | "UPI" | null;
  paidAt?: Date | null;
  statusHistory?: IOrder["statusHistory"];
  createdAt: Date;
  updatedAt: Date;
}): SerializedOwnerOrder {
  const items: SerializedOwnerOrderItem[] =
    Array.isArray(order.items) && order.items.length > 0
      ? order.items.map((it) => ({
          fileId: String(it.fileId),
          originalFilename: it.originalFilename,
          fileType: it.fileType,
          fileSize: it.fileSize,
          pageCount: it.pageCount,
          pageCountEstimated: Boolean(it.pageCountEstimated),
          copies: it.copies,
          colorMode: it.colorMode,
          sideMode: it.sideMode,
          paperSize: it.paperSize || "A4",
          pageRange: it.pageRange || "all",
          finishing: it.finishing || "none",
          estimatedCost: it.estimatedCost,
        }))
      : Array.isArray(order.files)
      ? order.files.map((f: unknown) => {
          const fileObj = f as {
            _id?: unknown;
            originalFilename?: string;
            fileType?: string;
            fileSize?: number;
          };
          return {
            fileId: fileObj?._id ? String(fileObj._id) : "",
            originalFilename: fileObj?.originalFilename || "Document",
            fileType: fileObj?.fileType || "application/pdf",
            fileSize: fileObj?.fileSize || 0,
            pageCount: order.numberOfPages,
            pageCountEstimated: false,
            copies: order.numberOfCopies,
            colorMode: order.printingPreferences?.colorMode || "bw",
            sideMode: order.printingPreferences?.sideMode || "single",
            paperSize: order.printingPreferences?.paperSize || "A4",
            pageRange: order.printingPreferences?.pageRange || "all",
            finishing: "none",
            estimatedCost: order.totalAmount,
          };
        })
      : [];

  const history =
    Array.isArray(order.statusHistory) && order.statusHistory.length > 0
      ? order.statusHistory.map((h) => ({
          status: h.status,
          timestamp: new Date(h.timestamp).toISOString(),
          note: h.note || "",
        }))
      : [
          {
            status: order.orderStatus,
            timestamp: new Date(order.createdAt).toISOString(),
            note: order.rejectionReason || "",
          },
        ];

  return {
    id: String(order._id),
    orderId: order.orderId,
    shopId: order.shopId,
    customerName: order.customerName || "Customer",
    customerPhone: order.customerPhone || "",
    specialInstructions: order.specialInstructions || "",
    documentCount: items.length || (Array.isArray(order.files) ? order.files.length : 0),
    numberOfPages: order.numberOfPages,
    numberOfCopies: order.numberOfCopies,
    totalAmount: order.totalAmount,
    orderStatus: order.orderStatus,
    rejectionReason: order.rejectionReason || "",
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod ?? null,
    paidAt: order.paidAt ? new Date(order.paidAt).toISOString() : null,
    items,
    statusHistory: history,
    createdAt: new Date(order.createdAt).toISOString(),
    updatedAt: new Date(order.updatedAt).toISOString(),
  };
}
