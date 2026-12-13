export const PAYMENT_METHODS = ['cash', 'upi', 'card', 'bank', 'cheque'];
export const UNITS = ['pcs', 'set', 'pair', 'litre', 'kg', 'box', 'kit', 'metre'];
// Current GST slabs (since 22 Sep 2025: 12% and 28% were abolished). Auto parts are mostly 18%.
export const GST_RATES = [0, 5, 18, 40];
// Older rates stay valid in the API so historic data, imports and returns on old invoices still work.
export const LEGACY_GST_RATES = [0.25, 3, 12, 28];
export const ALLOWED_GST_RATES = [...GST_RATES, ...LEGACY_GST_RATES];
export const DEFAULT_GST_RATE = 18;
export const DOC_TYPES = ['gst', 'non_gst'];
export const LANGS = ['en', 'mr'];
