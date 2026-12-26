export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { loadEnv } = await import("@/config/env");
    const { logger } = await import("@/lib/logging/logger");
    try {
      loadEnv();
      logger.info("Environment configuration validated");
    } catch (error) {
      logger.fatal({ err: error }, "Application startup failed due to invalid configuration");
      throw error;
    }
  }
}
