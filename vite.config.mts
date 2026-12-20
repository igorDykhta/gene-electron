import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    fs: {
      deny: [
        "**/data/**",
        "**/*.db*",
        "**/*.sqlite*",
        "**/.git/**",
        "**/.env*",
      ],
    },
  },
});
