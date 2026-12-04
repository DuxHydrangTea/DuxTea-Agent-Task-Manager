import { render } from "solid-js/web";
import App from "./App";
import "./styles/tokens.css";
import "./styles/app.css";

const root = document.getElementById("app");
if (root) {
  render(() => <App />, root);
}
