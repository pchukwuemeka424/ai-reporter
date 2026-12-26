import { getEnv } from "@/config/env";
import { UserError } from "@/lib/errors";
import { getRedis } from "@/lib/redis/client";
import { decryptSecret, encryptSecret } from "@/lib/security/encryption";
import { fetchWithTimeout } from "@/lib/llm/http";
import { SocialAccount } from "@/models/SocialAccount";
import { connectDatabase } from "@/lib/database/connection";

const TTL = 600;

interface OAuthState {
  clientId: string;
  platform: "facebook" | "linkedin";
  userId: string;
}

interface PageChoice {
  pageId: string;
  pageName: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
}

function redirectUri(platform: string) {
  return `${getEnv().APP_URL}/api/social/${platform}/callback`;
}

export function oauthConfigured(platform: "facebook" | "linkedin") {
  const env = getEnv();
  return platform === "linkedin"
    ? Boolean(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET)
    : Boolean(env.FACEBOOK_APP_ID && env.FACEBOOK_APP_SECRET);
}

export async function startOAuth(input: OAuthState): Promise<string> {
  if (!oauthConfigured(input.platform)) {
    throw new UserError(`${input.platform === "linkedin" ? "LinkedIn" : "Facebook"} app credentials are not configured`);
  }
  const state = crypto.randomUUID();
  await getRedis().set(`oauth:${state}`, encryptSecret(JSON.stringify(input)), "EX", TTL);
  const env = getEnv();
  if (input.platform === "linkedin") {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: env.LINKEDIN_CLIENT_ID!,
      redirect_uri: redirectUri("linkedin"),
      state,
      scope: "w_organization_social r_organization_social rw_organization_admin",
    });
    return `https://www.linkedin.com/oauth/v2/authorization?${params}`;
  }
  const params = new URLSearchParams({
    client_id: env.FACEBOOK_APP_ID!,
    redirect_uri: redirectUri("facebook"),
    state,
    scope: "pages_show_list,pages_manage_posts,pages_read_engagement",
    response_type: "code",
  });
  return `https://www.facebook.com/${env.FACEBOOK_GRAPH_VERSION}/dialog/oauth?${params}`;
}

async function readState(state: string): Promise<OAuthState> {
  const stored = await getRedis().get(`oauth:${state}`);
  if (!stored) throw new UserError("This connection link has expired. Start again.");
  await getRedis().del(`oauth:${state}`);
  return JSON.parse(decryptSecret(stored)) as OAuthState;
}

async function linkedInPages(code: string): Promise<PageChoice[]> {
  const env = getEnv();
  const tokenResponse = await fetchWithTimeout(
    "https://www.linkedin.com/oauth/v2/accessToken",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: env.LINKEDIN_CLIENT_ID!,
        client_secret: env.LINKEDIN_CLIENT_SECRET!,
        redirect_uri: redirectUri("linkedin"),
      }),
    },
    20_000,
  );
  if (!tokenResponse.ok) throw new UserError("LinkedIn did not return an access token");
  const token = (await tokenResponse.json()) as {
    access_token: string;
    expires_in?: number;
    refresh_token?: string;
  };
  const aclResponse = await fetchWithTimeout(
    "https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED",
    {
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        "X-Restli-Protocol-Version": "2.0.0",
        "Linkedin-Version": env.LINKEDIN_API_VERSION,
      },
    },
    20_000,
  );
  if (!aclResponse.ok) throw new UserError("LinkedIn did not return the pages this account administers");
  const acl = (await aclResponse.json()) as {
    elements?: Array<{ organization?: string; organizationTarget?: string }>;
  };
  const expiresAt = token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : undefined;
  const pages: PageChoice[] = [];
  for (const element of acl.elements ?? []) {
    const urn = element.organization || element.organizationTarget;
    const pageId = urn?.split(":").pop();
    if (!pageId) continue;
    const orgResponse = await fetchWithTimeout(
      `https://api.linkedin.com/rest/organizations/${pageId}`,
      {
        headers: {
          Authorization: `Bearer ${token.access_token}`,
          "X-Restli-Protocol-Version": "2.0.0",
          "Linkedin-Version": env.LINKEDIN_API_VERSION,
        },
      },
      20_000,
    );
    const org = orgResponse.ok ? ((await orgResponse.json()) as { localizedName?: string }) : {};
    pages.push({
      pageId,
      pageName: org.localizedName || `LinkedIn page ${pageId}`,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresAt,
    });
  }
  return pages;
}

async function facebookPages(code: string): Promise<PageChoice[]> {
  const env = getEnv();
  const version = env.FACEBOOK_GRAPH_VERSION;
  const short = await fetchWithTimeout(
    `https://graph.facebook.com/${version}/oauth/access_token?${new URLSearchParams({
      client_id: env.FACEBOOK_APP_ID!,
      client_secret: env.FACEBOOK_APP_SECRET!,
      redirect_uri: redirectUri("facebook"),
      code,
    })}`,
    {},
    20_000,
  );
  if (!short.ok) throw new UserError("Facebook did not return an access token");
  const shortToken = ((await short.json()) as { access_token: string }).access_token;
  const long = await fetchWithTimeout(
    `https://graph.facebook.com/${version}/oauth/access_token?${new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: env.FACEBOOK_APP_ID!,
      client_secret: env.FACEBOOK_APP_SECRET!,
      fb_exchange_token: shortToken,
    })}`,
    {},
    20_000,
  );
  const userToken = long.ok ? ((await long.json()) as { access_token: string }).access_token : shortToken;
  const accounts = await fetchWithTimeout(
    `https://graph.facebook.com/${version}/me/accounts?access_token=${encodeURIComponent(userToken)}`,
    {},
    20_000,
  );
  if (!accounts.ok) throw new UserError("Facebook did not return the pages this account manages");
  const payload = (await accounts.json()) as { data?: Array<{ id: string; name: string; access_token: string }> };
  return (payload.data ?? []).map((page) => ({
    pageId: page.id,
    pageName: page.name,
    accessToken: page.access_token,
  }));
}

export async function finishOAuth(platform: "facebook" | "linkedin", code: string, state: string) {
  const saved = await readState(state);
  if (saved.platform !== platform) throw new UserError("Connection state did not match");
  const pages = platform === "linkedin" ? await linkedInPages(code) : await facebookPages(code);
  if (pages.length === 0) throw new UserError("No pages were available to connect");
  const pendingId = crypto.randomUUID();
  await getRedis().set(
    `oauth-pending:${pendingId}`,
    encryptSecret(JSON.stringify({ ...saved, pages })),
    "EX",
    TTL,
  );
  return { clientId: saved.clientId, pendingId };
}

export async function listPendingPages(clientId: string, pendingId: string) {
  const stored = await getRedis().get(`oauth-pending:${pendingId}`);
  if (!stored) throw new UserError("The page list has expired. Connect again.");
  const pending = JSON.parse(decryptSecret(stored)) as OAuthState & { pages: PageChoice[] };
  if (pending.clientId !== clientId) throw new UserError("The page list has expired. Connect again.");
  return {
    platform: pending.platform,
    pages: pending.pages.map((page) => ({ pageId: page.pageId, pageName: page.pageName })),
  };
}

export async function saveChosenPage(input: { clientId: string; pendingId: string; pageId: string; userId: string }) {
  await connectDatabase();
  const stored = await getRedis().get(`oauth-pending:${input.pendingId}`);
  if (!stored) throw new UserError("The page list has expired. Connect again.");
  const pending = JSON.parse(decryptSecret(stored)) as OAuthState & { pages: PageChoice[] };
  if (pending.clientId !== input.clientId) throw new UserError("The page list has expired. Connect again.");
  const page = pending.pages.find((item) => item.pageId === input.pageId);
  if (!page) throw new UserError("Choose one of the listed pages");
  await SocialAccount.findOneAndUpdate(
    { clientId: input.clientId, platform: pending.platform },
    {
      $set: {
        pageId: page.pageId,
        pageName: page.pageName,
        encryptedAccessToken: encryptSecret(page.accessToken),
        encryptedRefreshToken: page.refreshToken ? encryptSecret(page.refreshToken) : undefined,
        expiresAt: page.expiresAt ? new Date(page.expiresAt) : undefined,
        connectedBy: input.userId,
      },
    },
    { upsert: true },
  );
  await getRedis().del(`oauth-pending:${input.pendingId}`);
  const { ContentDraft } = await import("@/models/ContentDraft");
  const { scheduleApprovedDraft } = await import("@/services/publishing/publish.service");
  const approved = await ContentDraft.find({
    clientId: input.clientId,
    platform: pending.platform,
    status: "approved",
  }).select("_id");
  for (const draft of approved) {
    await scheduleApprovedDraft(String(draft._id), input.clientId);
  }
}

export async function listSocialAccounts(clientId: string) {
  await connectDatabase();
  const accounts = await SocialAccount.find({ clientId }).lean();
  return accounts.map((account) => ({
    platform: account.platform,
    pageId: account.pageId,
    pageName: account.pageName,
    expiresAt: account.expiresAt,
  }));
}
