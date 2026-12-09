import QRCode from 'qrcode';

// HDFC SmartHub Vyapar merchant (Bharat QR, accepts UPI and cards). Terminal 82449787.
export const DEFAULT_MERCHANT_UPI_VPA =
  process.env.NEXT_PUBLIC_MERCHANT_UPI_VPA || 'vallabhanenivyora.82449787@hdfcbank';
export const DEFAULT_MERCHANT_NAME = process.env.NEXT_PUBLIC_MERCHANT_NAME || 'VALLABHANENI VYORA';
/** The bank's fixed QR, cropped to the code only (same data as the printed SmartHub QR). */
export const MERCHANT_QR_IMAGE = '/img/vyomi-payment-qr.png';

/**
 * Generates an NPCI-compliant UPI payment intent string.
 *
 * Format:
 * upi://pay?pa=<VPA>&pn=<PayeeName>&am=<Amount>&cu=INR&tn=<TransactionNote>
 *
 * When scanned by PhonePe, Google Pay, Paytm, BHIM, CRED, etc.,
 * the app automatically reads the `am` parameter and pre-fills
 * the exact payable amount based on the selected membership plan.
 */
export function generateUpiString(params: {
  vpa?: string;
  payeeName?: string;
  amountInr: number;
  transactionNote: string;
  referenceId?: string;
}): string {
  const vpa = (params.vpa || DEFAULT_MERCHANT_UPI_VPA).trim();
  const payeeName = encodeURIComponent((params.payeeName || DEFAULT_MERCHANT_NAME).trim());
  const amount = params.amountInr.toFixed(2);
  const note = encodeURIComponent(params.transactionNote.trim());
  const ref = params.referenceId ? `&tr=${encodeURIComponent(params.referenceId)}` : '';

  return `upi://pay?pa=${vpa}&pn=${payeeName}&am=${amount}&cu=INR&tn=${note}${ref}`;
}

/**
 * Generates a high-resolution QR code Data URL (PNG) from a given string.
 */
export async function generateQrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, {
    width: 520,
    margin: 2,
    color: {
      dark: '#18181B', // Deep obsidian
      light: '#FFFFFF', // Pure white
    },
    errorCorrectionLevel: 'Q',
  });
}
