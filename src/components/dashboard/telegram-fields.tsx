"use client";

import { useEffect, useRef, useState } from "react";
import { apiSend } from "@/lib/api/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface DiscoverPayload {
  userIds: string[];
  hint: string;
  startUrl?: string;
  bot?: { username?: string; name: string };
}

function mergeIds(current: string, found: string[]) {
  const existing = current
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set([...existing, ...found])].join(", ");
}

export function TelegramCredentialFields({
  active,
  token,
  ids,
  tokenConfigured,
  tokenId = "telegramBotToken",
  idsId = "telegramIds",
  tokenLabel = "Bot token",
  idsLabel = "Authorized user IDs",
  onTokenChange,
  onIdsChange,
}: {
  active: boolean;
  token: string;
  ids: string;
  tokenConfigured?: boolean;
  tokenId?: string;
  idsId?: string;
  tokenLabel?: string;
  idsLabel?: string;
  onTokenChange: (value: string) => void;
  onIdsChange: (value: string) => void;
}) {
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [looking, setLooking] = useState(false);
  const [startUrl, setStartUrl] = useState("");
  const [waiting, setWaiting] = useState(false);
  const idsRef = useRef(ids);
  const onIdsChangeRef = useRef(onIdsChange);

  useEffect(() => {
    idsRef.current = ids;
    onIdsChangeRef.current = onIdsChange;
  }, [ids, onIdsChange]);

  useEffect(() => {
    if (!active) return;
    const entered = token.trim();
    if (!entered && !tokenConfigured) return;
    if (entered && entered.length < 20) return;

    let cancelled = false;

    async function lookup() {
      setLooking(true);
      try {
        const result = await apiSend<DiscoverPayload>("/api/telegram/discover", "POST", entered ? { token: entered } : {});
        if (cancelled) return false;
        setError("");
        setHint(result.hint);
        setStartUrl(result.startUrl ?? "");
        setWaiting(result.userIds.length === 0);
        if (result.userIds.length) {
          onIdsChangeRef.current(mergeIds(idsRef.current, result.userIds));
          return true;
        }
        return false;
      } catch (caught) {
        if (cancelled) return false;
        const message = caught instanceof Error ? caught.message : "Could not read Telegram users.";
        const fatal = /does not look valid|rejected this bot token|Enter a Telegram bot token/i.test(message);
        setHint("");
        setError(fatal || /Retrying/.test(message) ? message : "Could not reach Telegram. Retrying…");
        return fatal;
      } finally {
        if (!cancelled) setLooking(false);
      }
    }

    async function poll() {
      await new Promise((resolve) => setTimeout(resolve, 400));
      while (!cancelled) {
        const done = await lookup();
        if (cancelled || done) return;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }

    void poll();
    return () => {
      cancelled = true;
    };
  }, [active, token, tokenConfigured]);

  const showStatus = Boolean(token.trim() || tokenConfigured);

  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor={tokenId}>{tokenLabel}</Label>
        <Input
          id={tokenId}
          type="password"
          value={token}
          onChange={(event) => onTokenChange(event.target.value)}
          placeholder="Leave blank to keep the saved token"
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={idsId}>{idsLabel}</Label>
        <Input
          id={idsId}
          value={ids}
          onChange={(event) => onIdsChange(event.target.value)}
          placeholder="Filled automatically after you message the bot"
        />
        {showStatus && looking ? <p className="text-xs text-muted-foreground">Looking up Telegram user IDs…</p> : null}
        {showStatus && hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        {showStatus && startUrl && (waiting || !ids.trim()) ? (
          <a className="text-xs font-medium text-[#1d4ed8] underline" href={startUrl} target="_blank" rel="noreferrer">
            Open the bot and tap Start
          </a>
        ) : null}
        {showStatus && error ? <p className="text-xs text-amber-600">{error}</p> : null}
      </div>
    </>
  );
}
