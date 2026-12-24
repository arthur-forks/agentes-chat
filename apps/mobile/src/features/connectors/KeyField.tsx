import * as Clipboard from "expo-clipboard";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, View } from "react-native";
import { Button, fieldText, GROUPED_ROW } from "@/ui";
import { useColors } from "../shared/hooks";

/** The key's row: the field as a secret, "Colar" beside it while it is empty. */
export function KeyField({
  value,
  onChange,
  label,
  placeholder,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  /** Under no header of its own: the label inside the empty field (under one, it would say the header again). */
  placeholder?: string;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const c = useColors();
  return (
    <View style={styles.keyRow}>
      <TextInput
        value={value}
        onChangeText={onChange}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        textContentType="none"
        {...(placeholder ? { placeholder, placeholderTextColor: c.faint } : {})}
        accessibilityLabel={label}
        returnKeyType="done"
        onSubmitEditing={onSubmit}
        style={[fieldText("callout"), styles.input, { color: c.ink }]}
      />
      {/* A button keeps to its row's top (`alignSelf: flex-start`): its box holds it on the field's middle. */}
      {value ? null : (
        <View>
          <Button
            variant="secondary"
            size="sm"
            label={t("mobile.connectors.paste")}
            onPress={() => void Clipboard.getStringAsync().then((v) => onChange(v.trim()))}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { flex: 1, paddingVertical: 12, paddingHorizontal: 0 },
  // A row of the list on its own: a grouped row's height and sides (`GROUPED_ROW`), "Colar" at its end.
  keyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: GROUPED_ROW.minHeight,
    paddingHorizontal: GROUPED_ROW.padX,
  },
});
