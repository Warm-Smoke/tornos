import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import { initSyntax } from "./editor/syntax";
import "./editor/middleClick";
import "./styles/main.css";

// highlighting must not block startup: if the Rust part fails, the editor still opens
initSyntax()
  .catch((e) => console.error("[syntax]", e))
  .finally(() => createApp(App).use(createPinia()).mount("#app"));
