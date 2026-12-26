import { getEnv } from "@/config/env";
import { fetchWithTimeout } from "@/lib/llm/http";
import { toLinkedInCommentary } from "@/lib/publishing/linkedin-text";
import { PublishRejectedError, PublishUnclearError, type PublishAdapter, type PublishRequest } from "@/lib/publishing/types";

let override: PublishAdapter | null = null;

export function setPublishAdapter(adapter: PublishAdapter | null) {
  override = adapter;
}

export async function publishToNetwork(request: PublishRequest) {
  if (override) return override(request);
  return request.platform === "linkedin" ? publishLinkedIn(request) : publishFacebook(request);
}

function classify(status: number, body: string): never {
  const detail = body.slice(0, 300);
  if (status >= 400 && status < 500) throw new PublishRejectedError(`The network refused the post (${status}): ${detail}`);
  throw new PublishUnclearError(`The network did not confirm the post (${status}): ${detail}`);
}

async function publishLinkedIn(request: PublishRequest) {
  const version = getEnv().LINKEDIN_API_VERSION;
  let response: Response;
  try {
    response = await fetchWithTimeout(
      "https://api.linkedin.com/rest/posts",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${request.accessToken}`,
          "Content-Type": "application/json",
          "X-Restli-Protocol-Version": "2.0.0",
          "Linkedin-Version": version,
        },
        body: JSON.stringify({
          author: `urn:li:organization:${request.pageId}`,
          commentary: toLinkedInCommentary(request.text),
          visibility: "PUBLIC",
          distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
          lifecycleState: "PUBLISHED",
          isReshareDisabledByAuthor: false,
        }),
      },
      20_000,
    );
  } catch (error) {
    throw new PublishUnclearError(error instanceof Error ? error.message : "LinkedIn request failed");
  }
  const body = await response.text();
  if (response.status !== 201) classify(response.status, body);
  const id = response.headers.get("x-restli-id");
  if (!id) throw new PublishUnclearError("LinkedIn accepted the request but returned no post id");
  return { externalPostId: id, externalUrl: `https://www.linkedin.com/feed/update/${id}/` };
}

async function publishFacebook(request: PublishRequest) {
  const version = getEnv().FACEBOOK_GRAPH_VERSION;
  let response: Response;
  try {
    response = await fetchWithTimeout(
      `https://graph.facebook.com/${version}/${request.pageId}/feed`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: request.text, access_token: request.accessToken }),
      },
      20_000,
    );
  } catch (error) {
    throw new PublishUnclearError(error instanceof Error ? error.message : "Facebook request failed");
  }
  const body = await response.text();
  if (!response.ok) classify(response.status, body);
  let payload: { id?: string };
  try {
    payload = JSON.parse(body) as { id?: string };
  } catch {
    throw new PublishUnclearError("Facebook accepted the request but returned an unreadable response");
  }
  if (!payload.id) throw new PublishUnclearError("Facebook accepted the request but returned no post id");
  return { externalPostId: payload.id, externalUrl: `https://www.facebook.com/${payload.id}` };
}
