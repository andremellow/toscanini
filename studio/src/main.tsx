import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { drawLarge } from "./ui";

drawLarge();
createRoot(document.getElementById("root")!).render(<App />);
