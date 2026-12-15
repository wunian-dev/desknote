import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import ImagePreview from "./ImagePreview";
import "./styles.css";

const isPreview = getCurrentWindow().label === "image-preview";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isPreview ? <ImagePreview /> : <App />}
  </React.StrictMode>,
);
