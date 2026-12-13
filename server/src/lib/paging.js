export function pageParams(q, { sorts, defaultSort, defaultDir = 'asc', maxPageSize = 100 }) {
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const pageSize = Math.min(maxPageSize, Math.max(1, parseInt(q.pageSize, 10) || 25));
  const sortKey = sorts[q.sort] ? q.sort : defaultSort;
  const dir = (q.dir || defaultDir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  return { page, pageSize, offset: (page - 1) * pageSize, orderBy: `${sorts[sortKey]} ${dir}, 1` };
}
export const pageResult = (items, total, p) => ({ items, total, page: p.page, pageSize: p.pageSize });
export const likeEscape = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);
// Split a search box into AND-ed tokens
export const tokens = (s) => String(s ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
