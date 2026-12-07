import "../style/base.css";
import "../style/app.css";
import { readConfig } from "../core/config";
import { $ } from "../core/ui/dom";
import { ControllerApp } from "./app";

const app = new ControllerApp(readConfig());
$("#app").append(app.el);
(window as unknown as { asobiController: ControllerApp }).asobiController = app;
app.start();
