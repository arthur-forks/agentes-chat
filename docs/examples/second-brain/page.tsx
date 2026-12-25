import { useRoute } from "@agenteschat/app-kit";
import { NotesPlace } from "./page/notes";
import { PlacesPlace } from "./page/places";
import { QuestionsPlace } from "./page/questions";

export default function SecondBrain() {
  const { route } = useRoute();
  if (route.startsWith("/questions")) return <QuestionsPlace />;
  return route.startsWith("/places") ? <PlacesPlace /> : <NotesPlace />;
}
