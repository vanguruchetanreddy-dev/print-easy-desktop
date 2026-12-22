import { z } from "zod";

const priceNumber = z
  .number({ message: "Price must be a valid number" })
  .finite()
  .min(0, "Price cannot be negative")
  .max(100000, "Price exceeds maximum allowed limit");

export const additionalServiceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Service name must be at least 2 characters")
    .max(80, "Service name is too long"),
  price: priceNumber,
  unit: z
    .string()
    .trim()
    .min(1, "Unit is required")
    .max(40, "Unit label is too long"),
});

export const shopPricingSchema = z.object({
  bwSinglePerPage: priceNumber,
  bwDoublePerPage: priceNumber,
  colorSinglePerPage: priceNumber,
  colorDoublePerPage: priceNumber,
  photocopyBwPerPage: priceNumber,
  photocopyColorPerPage: priceNumber,
  spiralBinding: priceNumber,
  laminationA4: priceNumber,
  scanningPerPage: priceNumber,
  currency: z.string().trim().min(1).max(10).default("INR"),
  additionalServices: z.array(additionalServiceSchema).max(20).default([]),
});

export const shopRegistrationSchema = z.object({
  shopName: z
    .string()
    .trim()
    .min(2, "Shop name must be at least 2 characters")
    .max(120, "Shop name is too long"),
  ownerName: z
    .string()
    .trim()
    .min(2, "Owner name must be at least 2 characters")
    .max(80, "Owner name is too long"),
  phone: z
    .string()
    .trim()
    .min(7, "Please enter a valid mobile number")
    .max(20, "Mobile number is too long")
    .regex(/^[+0-9\s()-]+$/, "Mobile number contains invalid characters"),
  address: z
    .string()
    .trim()
    .min(5, "Please enter the complete shop address")
    .max(300, "Shop address is too long"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address")
    .max(120, "Email is too long"),
  pricing: shopPricingSchema.partial().optional(),
});

export const shopUpdateSchema = z
  .object({
    shopName: z
      .string()
      .trim()
      .min(2, "Shop name must be at least 2 characters")
      .max(120, "Shop name is too long")
      .optional(),
    ownerName: z
      .string()
      .trim()
      .min(2, "Owner name must be at least 2 characters")
      .max(80, "Owner name is too long")
      .optional(),
    phone: z
      .string()
      .trim()
      .min(7, "Please enter a valid mobile number")
      .max(20, "Mobile number is too long")
      .regex(/^[+0-9\s()-]+$/, "Mobile number contains invalid characters")
      .optional(),
    address: z
      .string()
      .trim()
      .min(5, "Please enter the complete shop address")
      .max(300, "Shop address is too long")
      .optional(),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Please enter a valid email address")
      .max(120, "Email is too long")
      .optional(),
    pricing: shopPricingSchema.partial().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update.",
  });
