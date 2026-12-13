import { fiscalYear } from '@apm/shared';

// Series letter after the shop prefix. Total length stays <= 16 characters (GST requirement) with a 3-char prefix.
const SUFFIX = { sale_gst: '', sale_non_gst: 'B', purchase: 'P', sale_return: 'C', purchase_return: 'D' };

/** Allocates the next gap-free number for a series. Must run inside the document's transaction. */
export async function nextDocNo(client, docType, dateStr, prefix) {
  const fy = fiscalYear(dateStr);
  const { rows } = await client.query(
    `INSERT INTO doc_sequences (doc_type, fiscal_year, last_no) VALUES ($1,$2,1)
     ON CONFLICT (doc_type, fiscal_year) DO UPDATE SET last_no = doc_sequences.last_no + 1
     RETURNING last_no`, [docType, fy]);
  return `${prefix}${SUFFIX[docType]}/${fy}/${String(rows[0].last_no).padStart(5, '0')}`;
}
