/** Somebody without a name shows by their number, and one that hides it too still has to be called something. */
export const nameOf = ({ name, number }: { name: string | null; number: string | null }) =>
  name || (number ? `+${number}` : "Someone without a name");

/** Words from elsewhere, such as Meta's, end with a full stop or without. */
export const sentence = (words: string) => (/[.!?]$/.test(words) ? words : `${words}.`);

/** Whose a conversation is to answer, for whoever looks. */
export const hasIt = (has: { id: string; name: string }, viewer: { id: string }) =>
  has.id === viewer.id ? "You have it" : `${has.name} has it`;
