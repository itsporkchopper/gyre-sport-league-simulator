import { defineConfig } from "vite";
export default defineConfig({ base: "./", server: { fs: { allow: [".."] } }, build: { chunkSizeWarningLimit: 700, rollupOptions: { input: { franchise: "index.html", broadcast: "broadcast.html", playerlab: "playerlab.html" } } } });
