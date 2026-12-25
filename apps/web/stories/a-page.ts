/** A site's sign-in with a captcha, as a picture of an app's browser: a JPEG in base64. */
export function aPage(width: number, height: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("no canvas");
  const box = (color: string, x: number, y: number, w: number, h: number) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  };
  const say = (text: string, x: number, y: number, size: number, color = "#24304a") => {
    c.fillStyle = color;
    c.font = `600 ${size}px sans-serif`;
    c.fillText(text, x, y);
  };
  box("#f3f5f8", 0, 0, width, height);
  box("#1f4b99", 0, 0, width, 72);
  say("Tax portal", 40, 46, 26, "#ffffff");
  const left = width / 2 - 220;
  box("#ffffff", left, 130, 440, 470);
  say("Sign in", left + 32, 184, 28);
  for (const [i, field] of ["Company number", "Password", "Letters in the picture"].entries()) {
    say(field, left + 32, 232 + i * 82, 15);
    box("#dde3ec", left + 32, 242 + i * 82, 376, 40);
  }
  say("48213-0", left + 44, 268, 16);
  say("••••••••••", left + 44, 350, 16);
  box("#c9d6ea", left + 32, 470, 180, 56);
  say("7 K q 4 M", left + 48, 508, 28, "#5b6b8c");
  box("#1f4b99", left + 32, 546, 376, 40);
  say("Continue", left + 184, 572, 16, "#ffffff");
  return canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "";
}
