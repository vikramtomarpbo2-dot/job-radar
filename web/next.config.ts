import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Amplify injects these at build time; the browser client needs them (both are safe to ship: RLS protects the data)
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL,
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  serverExternalPackages: ["nodemailer"],
};

export default nextConfig;
