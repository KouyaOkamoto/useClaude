import { defineConfig } from "vite";

// GitHub Pages ではビルドしないので、build.sh で dist/ を toys/script-dungeon/ 直下に写してコミットする
export default defineConfig({
  base: "./",
  build: { outDir: "dist", assetsDir: "build", chunkSizeWarningLimit: 2000 },
  worker: { format: "es" },
});
