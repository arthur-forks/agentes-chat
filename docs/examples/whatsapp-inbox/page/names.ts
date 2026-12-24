/** Somebody without a name shows by their number, and one that hides it too still has to be called something. */
export const nameOf = ({ name, number }: { name: string | null; number: string | null }) =>
  name || (number ? `+${number}` : "Someone without a name");
