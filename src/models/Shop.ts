import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { ShopPricing } from "../types/domain";

export interface IShop extends Document {
  _id: mongoose.Types.ObjectId;
  shopName: string;
  shopId: string;
  ownerId: mongoose.Types.ObjectId;
  ownerName: string;
  email: string;
  phone: string;
  address: string;
  qrCode: string;
  qrTargetUrl: string;
  qrVersion: number;
  qrUpdatedAt: Date | null;
  defaultPrinter: string;
  pricing: ShopPricing;
  createdAt: Date;
  updatedAt: Date;
}

const AdditionalServiceSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    price: { type: Number, required: true, min: 0 },
    unit: { type: String, required: true, trim: true, maxlength: 40 },
  },
  { _id: false }
);

const ShopSchema = new Schema<IShop>(
  {
    shopName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    shopId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
      index: true,
    },
    ownerName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 120,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 30,
    },
    address: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    qrCode: {
      type: String,
      default: "",
    },
    qrTargetUrl: {
      type: String,
      default: "",
    },
    qrVersion: {
      type: Number,
      default: 1,
      min: 1,
    },
    qrUpdatedAt: {
      type: Date,
      default: null,
    },
    defaultPrinter: {
      type: String,
      default: "",
      trim: true,
      maxlength: 200,
    },
    pricing: {
      bwSinglePerPage: { type: Number, default: 2, min: 0 },
      bwDoublePerPage: { type: Number, default: 3, min: 0 },
      colorSinglePerPage: { type: Number, default: 10, min: 0 },
      colorDoublePerPage: { type: Number, default: 18, min: 0 },
      photocopyBwPerPage: { type: Number, default: 1.5, min: 0 },
      photocopyColorPerPage: { type: Number, default: 8, min: 0 },
      spiralBinding: { type: Number, default: 30, min: 0 },
      laminationA4: { type: Number, default: 25, min: 0 },
      scanningPerPage: { type: Number, default: 5, min: 0 },
      currency: { type: String, default: "INR", trim: true, maxlength: 10 },
      additionalServices: { type: [AdditionalServiceSchema], default: [] },
    },
  },
  {
    timestamps: true,
  }
);

export const Shop: Model<IShop> =
  mongoose.models.Shop || mongoose.model<IShop>("Shop", ShopSchema);
