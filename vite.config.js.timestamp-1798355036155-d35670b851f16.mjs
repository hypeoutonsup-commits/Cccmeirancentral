// ../../agent/repos/Cccmeirancentral/vite.config.js
import { defineConfig } from "file:///agent/repos/Cccmeirancentral/node_modules/vite/dist/node/index.js";
import react from "file:///agent/repos/Cccmeirancentral/node_modules/@vitejs/plugin-react/dist/index.js";
import netlify from "file:///agent/repos/Cccmeirancentral/node_modules/@netlify/vite-plugin/dist/main.js";
var vite_config_default = defineConfig({
  base: "/",
  plugins: [react({ jsxRuntime: "automatic" }), netlify()],
  build: {
    outDir: "dist",
    emptyOutDir: true
  },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/daily-commit": "http://127.0.0.1:8080"
    }
  }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vYWdlbnQvcmVwb3MvQ2NjbWVpcmFuY2VudHJhbC92aXRlLmNvbmZpZy5qcyJdLAogICJzb3VyY2VzQ29udGVudCI6IFsiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIi9hZ2VudC9yZXBvcy9DY2NtZWlyYW5jZW50cmFsXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCIvYWdlbnQvcmVwb3MvQ2NjbWVpcmFuY2VudHJhbC92aXRlLmNvbmZpZy5qc1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9pbXBvcnRfbWV0YV91cmwgPSBcImZpbGU6Ly8vYWdlbnQvcmVwb3MvQ2NjbWVpcmFuY2VudHJhbC92aXRlLmNvbmZpZy5qc1wiO2ltcG9ydCB7IGRlZmluZUNvbmZpZyB9IGZyb20gXCJ2aXRlXCI7XG5pbXBvcnQgcmVhY3QgZnJvbSBcIkB2aXRlanMvcGx1Z2luLXJlYWN0XCI7XG5pbXBvcnQgbmV0bGlmeSBmcm9tIFwiQG5ldGxpZnkvdml0ZS1wbHVnaW5cIjtcblxuZXhwb3J0IGRlZmF1bHQgZGVmaW5lQ29uZmlnKHtcbiAgYmFzZTogXCIvXCIsXG4gIHBsdWdpbnM6IFtyZWFjdCh7IGpzeFJ1bnRpbWU6IFwiYXV0b21hdGljXCIgfSksIG5ldGxpZnkoKV0sXG4gIGJ1aWxkOiB7XG4gICAgb3V0RGlyOiBcImRpc3RcIixcbiAgICBlbXB0eU91dERpcjogdHJ1ZSxcbiAgfSxcbiAgc2VydmVyOiB7XG4gICAgcHJveHk6IHtcbiAgICAgIFwiL2FwaVwiOiBcImh0dHA6Ly8xMjcuMC4wLjE6ODA4MFwiLFxuICAgICAgXCIvZGFpbHktY29tbWl0XCI6IFwiaHR0cDovLzEyNy4wLjAuMTo4MDgwXCIsXG4gICAgfSxcbiAgfSxcbn0pO1xuIl0sCiAgIm1hcHBpbmdzIjogIjtBQUF5USxTQUFTLG9CQUFvQjtBQUN0UyxPQUFPLFdBQVc7QUFDbEIsT0FBTyxhQUFhO0FBRXBCLElBQU8sc0JBQVEsYUFBYTtBQUFBLEVBQzFCLE1BQU07QUFBQSxFQUNOLFNBQVMsQ0FBQyxNQUFNLEVBQUUsWUFBWSxZQUFZLENBQUMsR0FBRyxRQUFRLENBQUM7QUFBQSxFQUN2RCxPQUFPO0FBQUEsSUFDTCxRQUFRO0FBQUEsSUFDUixhQUFhO0FBQUEsRUFDZjtBQUFBLEVBQ0EsUUFBUTtBQUFBLElBQ04sT0FBTztBQUFBLE1BQ0wsUUFBUTtBQUFBLE1BQ1IsaUJBQWlCO0FBQUEsSUFDbkI7QUFBQSxFQUNGO0FBQ0YsQ0FBQzsiLAogICJuYW1lcyI6IFtdCn0K
