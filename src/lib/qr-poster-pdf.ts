import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { generateShopQrPngBuffer } from "@/lib/qr";

export interface ShopPosterInput {
  shopName: string;
  shopId: string;
  phone?: string;
  address?: string;
  email?: string;
  qrTargetUrl: string;
}

function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export async function generateShopPosterPdf(
  input: ShopPosterInput
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  // A4 portrait in PDF points
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const page = pdfDoc.addPage([pageWidth, pageHeight]);

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const emerald = rgb(0.086, 0.502, 0.239); // #16803d
  const emeraldLight = rgb(0.925, 0.984, 0.949); // #ecfdf2
  const slateDark = rgb(0.059, 0.09, 0.165); // #0f172a
  const slateMuted = rgb(0.392, 0.455, 0.545); // #64748b
  const borderGray = rgb(0.84, 0.87, 0.91);
  const white = rgb(1, 1, 1);

  // White page background
  page.drawRectangle({
    x: 0,
    y: 0,
    width: pageWidth,
    height: pageHeight,
    color: white,
  });

  // Top header bar
  page.drawRectangle({
    x: 0,
    y: pageHeight - 86,
    width: pageWidth,
    height: 86,
    color: slateDark,
  });
  page.drawRectangle({
    x: 0,
    y: pageHeight - 94,
    width: pageWidth,
    height: 8,
    color: emerald,
  });

  const brandText = "PRINT EASY";
  const brandSize = 18;
  const brandWidth = fontBold.widthOfTextAtSize(brandText, brandSize);
  page.drawText(brandText, {
    x: (pageWidth - brandWidth) / 2,
    y: pageHeight - 44,
    size: brandSize,
    font: fontBold,
    color: white,
  });

  const brandSub = "SMART DOCUMENT UPLOAD & PRINTING";
  const brandSubSize = 9.5;
  const brandSubWidth = fontRegular.widthOfTextAtSize(brandSub, brandSubSize);
  page.drawText(brandSub, {
    x: (pageWidth - brandSubWidth) / 2,
    y: pageHeight - 64,
    size: brandSubSize,
    font: fontRegular,
    color: rgb(0.75, 0.85, 0.8),
  });

  // Shop Name
  let cursorY = pageHeight - 142;
  const shopNameLines = wrapText(input.shopName, fontBold, 26, pageWidth - 96);
  for (const line of shopNameLines.slice(0, 2)) {
    const w = fontBold.widthOfTextAtSize(line, 26);
    page.drawText(line, {
      x: (pageWidth - w) / 2,
      y: cursorY,
      size: 26,
      font: fontBold,
      color: slateDark,
    });
    cursorY -= 32;
  }

  // Headline: Scan to Upload Documents
  cursorY -= 8;
  const headline = "Scan to Upload Documents";
  const headlineSize = 20;
  const headlineWidth = fontBold.widthOfTextAtSize(headline, headlineSize);
  page.drawText(headline, {
    x: (pageWidth - headlineWidth) / 2,
    y: cursorY,
    size: headlineSize,
    font: fontBold,
    color: emerald,
  });

  // Sub-headline pill: No App Installation Required
  cursorY -= 34;
  const pillText = "No App Installation Required";
  const pillFontSize = 12;
  const pillTextW = fontBold.widthOfTextAtSize(pillText, pillFontSize);
  const pillW = pillTextW + 36;
  const pillH = 26;
  page.drawRectangle({
    x: (pageWidth - pillW) / 2,
    y: cursorY - 6,
    width: pillW,
    height: pillH,
    color: emeraldLight,
    borderColor: emerald,
    borderWidth: 1,
  });
  page.drawText(pillText, {
    x: (pageWidth - pillTextW) / 2,
    y: cursorY + 2,
    size: pillFontSize,
    font: fontBold,
    color: emerald,
  });

  // QR Code Frame + Embedded PNG
  const qrBuffer = await generateShopQrPngBuffer(input.qrTargetUrl);
  const qrImage = await pdfDoc.embedPng(qrBuffer);
  const qrSize = 270;
  const framePadding = 22;
  const frameSize = qrSize + framePadding * 2;
  const frameX = (pageWidth - frameSize) / 2;
  const frameY = cursorY - 32 - frameSize;

  page.drawRectangle({
    x: frameX,
    y: frameY,
    width: frameSize,
    height: frameSize,
    color: white,
    borderColor: borderGray,
    borderWidth: 2,
  });

  page.drawImage(qrImage, {
    x: frameX + framePadding,
    y: frameY + framePadding,
    width: qrSize,
    height: qrSize,
  });

  // 3-step instructions under QR
  const stepsText =
    "1. Scan QR with Phone Camera   •   2. Upload PDF / DOCX / JPG / PNG   •   3. Pay Cash or UPI at Counter";
  const stepsSize = 9.8;
  const stepsW = fontRegular.widthOfTextAtSize(stepsText, stepsSize);
  page.drawText(stepsText, {
    x: (pageWidth - stepsW) / 2,
    y: frameY - 28,
    size: stepsSize,
    font: fontRegular,
    color: slateMuted,
  });

  // Bottom Shop Contact & ID Box
  const footerH = 128;
  const footerX = 48;
  const footerY = 44;
  const footerW = pageWidth - 96;

  page.drawRectangle({
    x: footerX,
    y: footerY,
    width: footerW,
    height: footerH,
    color: rgb(0.973, 0.98, 0.988),
    borderColor: borderGray,
    borderWidth: 1,
  });

  let infoY = footerY + footerH - 24;
  const idLine = `Shop ID: ${input.shopId}`;
  page.drawText(idLine, {
    x: footerX + 18,
    y: infoY,
    size: 11,
    font: fontBold,
    color: slateDark,
  });

  if (input.phone) {
    const phoneText = `Phone: ${input.phone}`;
    const phoneW = fontBold.widthOfTextAtSize(phoneText, 10.5);
    page.drawText(phoneText, {
      x: footerX + footerW - 18 - phoneW,
      y: infoY,
      size: 10.5,
      font: fontBold,
      color: slateDark,
    });
  }

  infoY -= 20;
  if (input.email) {
    page.drawText(`Email: ${input.email}`, {
      x: footerX + 18,
      y: infoY,
      size: 10,
      font: fontRegular,
      color: slateMuted,
    });
    infoY -= 18;
  }

  if (input.address) {
    const addrLines = wrapText(
      `Address: ${input.address}`,
      fontRegular,
      10,
      footerW - 36
    );
    for (const line of addrLines.slice(0, 2)) {
      page.drawText(line, {
        x: footerX + 18,
        y: infoY,
        size: 10,
        font: fontRegular,
        color: slateMuted,
      });
      infoY -= 15;
    }
  }

  page.drawText(`Direct Upload Link: ${input.qrTargetUrl}`, {
    x: footerX + 18,
    y: footerY + 14,
    size: 8.5,
    font: fontRegular,
    color: emerald,
  });

  return pdfDoc.save();
}
