// PROTOTYPE, throwaway. A kit of the real size: React, the bridge prototype's hooks and 26 parts of the product's kit
// in one script (gen.ts puts the bridge prototype's kit-react.tsx ahead of this file: imported for its effect alone,
// the bundler drops it). The page still draws with the prototype's five components; the product's parts are here to
// be parsed and run, so the time to show a page is the time a kit of that weight costs.
import * as P from "../../../../../packages/ui/src/index";

const NAMES = [
  "Avatar", "Button", "Checkbox", "Chip", "CloseButton", "DatePicker", "Dialog", "Disclosure", "Field", "FilterChip",
  "GroupHeading", "InfoHint", "Menu", "PageHeader", "PixelSpinner", "Popover", "ScrollArea", "SearchSelect",
  "Segmented", "Select", "Skeleton", "Stack", "StepTrack", "Tabs", "Tip", "Toolbar",
] as const;
(window as unknown as { __kit: { parts: unknown } }).__kit.parts = {
  Avatar: P.Avatar, Button: P.Button, Checkbox: P.Checkbox, Chip: P.Chip, CloseButton: P.CloseButton,
  DatePicker: P.DatePicker, Dialog: P.Dialog, Disclosure: P.Disclosure, Field: P.Field, FilterChip: P.FilterChip,
  GroupHeading: P.GroupHeading, InfoHint: P.InfoHint, Menu: P.Menu, PageHeader: P.PageHeader,
  PixelSpinner: P.PixelSpinner, Popover: P.Popover, ScrollArea: P.ScrollArea, SearchSelect: P.SearchSelect,
  Segmented: P.Segmented, Select: P.Select, Skeleton: P.Skeleton, Stack: P.Stack, StepTrack: P.StepTrack,
  Tabs: P.Tabs, Tip: P.Tip, Toolbar: P.Toolbar,
};
void NAMES;
