import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import { initSyntax } from "./editor/syntax";
import "./editor/middleClick";
import "./styles/main.css";

// підсвітка не має заважати запуску: якщо Rust-частина впала, редактор однаково відкриється
initSyntax()
  .catch((e) => console.error("[syntax]", e))
  .finally(() => createApp(App).use(createPinia()).mount("#app"));
