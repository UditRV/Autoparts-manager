// Indian financial year runs 1 April - 31 March. Input: 'YYYY-MM-DD' string.
export function fiscalYear(dateStr) {
  const [y, m] = String(dateStr).split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
