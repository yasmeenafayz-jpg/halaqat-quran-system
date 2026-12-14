import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "dist",
    sourcemap: false
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      // Local development only. `wrangler pages dev` runs the Functions
      // on port 8790; production uses the same /api paths on Cloudflare.
      "/api": {
        target: "http://127.0.0.1:8790",
        changeOrigin: true
      }
    }
  }
});
