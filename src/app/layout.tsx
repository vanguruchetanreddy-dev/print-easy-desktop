import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Print Easy Desktop — Smart Xerox & Printing Management",
  description:
    "Upload documents via QR code, manage print orders in real time, print safely on Windows, and track offline shop payments.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-sans">{children}</body>
    </html>
  );
}
