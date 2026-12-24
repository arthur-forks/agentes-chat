/**
 * `openOrg` (`standing.ts`) as text, for a function kept in the database: `row` is what its query calls a row of
 * `organizations`. In a file that imports nothing, since what writes such a function loads before `standing.ts` can.
 */
export const openOrgText = (row: string) => `${row}.standing = 'active' and ${row}.deletion_due_at is null`;
