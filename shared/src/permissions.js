export const ROLES = ['owner', 'manager', 'billing', 'stock'];
export const ASSIGNABLE_ROLES = ['manager', 'billing', 'stock'];

const P = {
  owner: ['*'],
  manager: [
    'products:read', 'products:write', 'stock:adjust', 'categories:write',
    'customers:read', 'customers:write', 'suppliers:read', 'suppliers:write',
    'sales:read', 'sales:write', 'purchases:read', 'purchases:write',
    'payments:customer', 'payments:supplier', 'returns:sales', 'returns:purchases',
    'reports:sales', 'reports:purchases', 'reports:stock', 'audit:read',
  ],
  billing: [
    'products:read', 'customers:read', 'customers:write',
    'sales:read', 'sales:write', 'payments:customer', 'returns:sales', 'reports:sales',
  ],
  stock: [
    'products:read', 'products:write', 'stock:adjust', 'categories:write',
    'suppliers:read', 'suppliers:write', 'purchases:read', 'purchases:write',
    'payments:supplier', 'returns:purchases', 'reports:purchases', 'reports:stock',
  ],
};

export const permissionsFor = (role) => (P[role] ?? []);
export const can = (role, perm) => {
  const list = P[role] ?? [];
  return list.includes('*') || list.includes(perm);
};
export const ALL_PERMISSIONS = [...new Set(Object.values(P).flat().filter((x) => x !== '*'))];
