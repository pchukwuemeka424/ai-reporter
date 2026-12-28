import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: [
    "@langchain/core",
    "@langchain/langgraph",
    "mongoose",
    "mongodb",
    "ioredis",
    "bullmq",
    "pino",
    "pino-pretty",
    "jsdom",
    "pdf-parse",
    "mammoth",
    "nodemailer",
    "resend",
  ],
  experimental: {
    serverActions: {
      bodySizeLimit: "12mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
