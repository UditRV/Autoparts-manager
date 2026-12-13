export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
export const Err = {
  validation: (details, message = 'Please check the highlighted fields') => new AppError(422, 'VALIDATION', message, details),
  unauthenticated: () => new AppError(401, 'UNAUTHENTICATED', 'Please sign in'),
  forbidden: () => new AppError(403, 'FORBIDDEN', 'You do not have permission to do this'),
  notFound: (what = 'Record') => new AppError(404, 'NOT_FOUND', `${what} not found`),
  duplicate: (field, message) => new AppError(409, 'DUPLICATE', message || `${field} already exists`, [{ path: field, code: 'duplicate' }]),
  insufficientStock: (items) => new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock for one or more items', items),
  overpayment: (max) => new AppError(409, 'OVERPAYMENT', `Amount exceeds the balance (${max})`, { max }),
  invalid: (code, message, details) => new AppError(409, code, message, details),
};

// Translate low-level Postgres errors into friendly AppErrors.
export function fromPgError(err) {
  if (!err || !err.code) return null;
  switch (err.code) {
    case '23505': {
      const c = err.constraint || '';
      const field = c.includes('barcode') ? 'barcode' : c.includes('code') ? 'product_code' : c.includes('email') ? 'email'
        : c.includes('supplier_invoice') ? 'supplier_invoice_no' : c.includes('categories') ? 'name' : c.includes('suppliers_name') ? 'name' : 'value';
      return Err.duplicate(field);
    }
    case '23514':
      if ((err.constraint || '').includes('stock_nonnegative')) return Err.insufficientStock([]);
      if ((err.constraint || '').includes('returned_range')) return Err.invalid('RETURN_EXCEEDS', 'Return quantity exceeds what was sold or bought');
      return Err.invalid('CONSTRAINT_VIOLATION', 'The value is not allowed', { constraint: err.constraint });
    case '23503':
      return Err.invalid('IN_USE', 'This record is linked to other records and cannot be changed this way');
    case '22P02':
    case '22003':
      return Err.validation([{ path: '', code: 'invalid' }]);
    case '40001':
    case '40P01':
      return new AppError(503, 'RETRY', 'The system was busy, please try again');
    default:
      return null;
  }
}
