import { issueCsrfCookie } from "@/lib/security/csrf";
import { jsonOk } from "@/lib/api/http";

export async function GET() {
  const token = await issueCsrfCookie();
  return jsonOk({ token });
}
