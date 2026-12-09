import { defineConfig } from "vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { serviceWorker } from "./sw-plugin.ts";

const BUILD_ID = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);

// GitHub Pages ではビルドしないので、build.sh で dist/ を toys/asobi/ 直下に写してコミットする。
// `npm run dev:https` は実機（スマホ）から LAN 経由で開くとき用（カメラ・Wake Lock に HTTPS が要る）
export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [...(mode === "https" ? [basicSsl()] : []), serviceWorker(BUILD_ID)],
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  build: {
    outDir: "dist",
    assetsDir: "build",
    rollupOptions: {
      input: {
        index: "index.html",
        host: "host.html",
        play: "play.html",
        avatar: "avatar.html",
        avatar3d: "avatar3d.html",
        gyro: "gyro.html",
      },
    },
  },
}));
