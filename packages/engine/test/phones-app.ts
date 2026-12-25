/** The app of the Building guide's example of an account an app holds (`packages/app/skills/accounts.md`), as written there. */
const guide = await Bun.file(new URL("../../app/skills/accounts.md", import.meta.url)).text();
const block = (fence: RegExp): string => {
  const [, code] = fence.exec(guide) ?? [];
  if (!code) throw new Error(`the guide has no ${fence}`);
  return code;
};
export const PHONES = {
  index: block(/```ts index\.ts\n([\s\S]*?)```/),
  "migrations/0001_phones.sql": block(/```sql\n-- migrations\/0001_phones\.sql\n([\s\S]*?)```/),
};
/** Its page. */
export const PHONES_PAGE = block(/```tsx page\.tsx\n([\s\S]*?)```/);
