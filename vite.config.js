import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import netlify from "@netlify/vite-plugin";

export default defineConfig({
  base: "/",
  plugins: [react({ jsxRuntime: "automatic" }), netlify()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/daily-commit": "http://127.0.0.1:8080",
    },
  },
});
