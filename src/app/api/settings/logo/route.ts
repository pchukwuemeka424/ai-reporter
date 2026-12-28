import { NextResponse } from "next/server";
import { withRequest } from "@/lib/api/guarded";
import { jsonError, jsonOk } from "@/lib/api/http";
import { assertSafeLogo } from "@/lib/branding/logo";
import { getLogo, saveLogo } from "@/services/settings/settings.service";
import { writeAuditLog } from "@/services/audit/audit.service";

export async function GET(request: Request) {
  return withRequest(request, async () => {
    const logo = await getLogo();
    if (!logo) return jsonError("Logo not found", 404);
    return new NextResponse(new Uint8Array(logo.buffer), {
      status: 200,
      headers: {
        "Content-Type": logo.mimeType,
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}

export async function POST(request: Request) {
  return withRequest(
    request,
    async () => {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return jsonError("File is required", 400);
      const buffer = Buffer.from(await file.arrayBuffer());
      const mimeType = assertSafeLogo(file.name, file.type, buffer);
      const settings = await saveLogo(buffer, mimeType);
      await writeAuditLog({
        actorType: "user",
        action: "settings.logo",
        resourceType: "system_settings",
        resourceId: "default",
        details: { filename: file.name, mimeType, byteSize: buffer.byteLength },
      });
      return jsonOk({
        logoConfigured: settings.logoConfigured,
        logoUpdatedAt: settings.logoUpdatedAt,
      });
    },
    { mutate: true, limit: 20 },
  );
}
