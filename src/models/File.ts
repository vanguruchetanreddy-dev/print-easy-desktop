import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IFile extends Document {
  _id: mongoose.Types.ObjectId;
  orderId: string;
  shopId: string;
  originalFilename: string;
  storagePath: string;
  fileType: string;
  fileSize: number;
  expiresAt: Date;
  createdAt: Date;
}

const FileSchema = new Schema<IFile>(
  {
    orderId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    shopId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    originalFilename: {
      type: String,
      required: true,
      trim: true,
    },
    storagePath: {
      type: String,
      required: true,
    },
    fileType: {
      type: String,
      required: true,
    },
    fileSize: {
      type: Number,
      required: true,
      min: 0,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

export const FileModel: Model<IFile> =
  mongoose.models.File || mongoose.model<IFile>("File", FileSchema);
