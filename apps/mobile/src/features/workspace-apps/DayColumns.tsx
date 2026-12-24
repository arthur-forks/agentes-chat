import { StyleSheet, View } from "react-native";
import { SPACE } from "@/ui/rhythm";
import { useColors } from "../shared/hooks";

/** A few days as small columns, today last, each `0` to `100` of the height. The words over them say what they count. */
export function DayColumns({ values, label }: { values: readonly number[]; label: string }) {
  const c = useColors();
  // A month's take the row's width, two weeks' stay as wide as a small picture of them.
  const month = values.length > 14;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[styles.days, month ? styles.month : null, { borderBottomColor: c.separator }]}
    >
      {values.map((height, day) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: a day is its place in the row
          key={day}
          style={[styles.day, { height: `${height}%`, backgroundColor: c.ink2 }]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  days: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: SPACE[1],
    width: 168,
    maxWidth: "100%",
    height: SPACE[6],
    marginTop: SPACE[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  month: { width: "100%", gap: 2 },
  day: { flex: 1, borderRadius: 1 },
});
