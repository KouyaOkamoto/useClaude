import "../style/base.css";
import "../style/app.css";
import "../style/avatar.css";
import { readConfig } from "../core/config";
import { $ } from "../core/ui/dom";
import { HostApp } from "./app";
import { registerServiceWorker } from "../core/util/sw";

registerServiceWorker();

const app = new HostApp(readConfig());
$("#app").append(app.el);
// 開発・E2E 用に触れるようにしておく
(window as unknown as { asobiHost: HostApp }).asobiHost = app;
