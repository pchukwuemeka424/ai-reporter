/** Only same-origin paths are allowed after sign-in. */
export function safeCallbackUrl(value: string | null | undefined): string {
  if (!value) return "/dashboard";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.includes("://")) {
    return "/dashboard";
  }
  return value;
}
