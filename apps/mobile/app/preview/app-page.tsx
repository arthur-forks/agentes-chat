// PROTOTYPE, throwaway. Measuring builds only: an app's page in the phone's WebView (`src/features/prototype-app-page`).
import { AppPageScreen } from "@/features/prototype-app-page/AppPageScreen";
import { PERF_BENCH } from "@/lib/perf-bench";
import { LandOn } from "@/ui/navigation";

export default function AppPagePreview() {
  return PERF_BENCH ? <AppPageScreen /> : <LandOn href="/" />;
}
