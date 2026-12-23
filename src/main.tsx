import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { initPwa } from "./lib/pwa";
// Fonts come with the app, so visitors' browsers don't contact a font service. The last four are for
// the VHS Rewind and Rental Night themes (font files only download once a theme uses them).
import "@fontsource-variable/bricolage-grotesque/opsz.css";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/kanit/700.css";
import "@fontsource/kanit/700-italic.css";
import "@fontsource/kanit/800.css";
import "@fontsource/kanit/800-italic.css";
import "@fontsource/vt323";
import "@fontsource/permanent-marker";
import "@fontsource/archivo-black";
import "./index.css";

initPwa();

createRoot(document.getElementById("root")!).render(<App />);
