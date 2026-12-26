"use client";

import { useState } from "react";

export function ErrorNote({ error }: { error?: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <p role="alert" className="rounded-md border border-[#e3b9b9] bg-[#fdf3f3] px-3 py-2 text-sm text-[#8a1c1c]">
      {message}
    </p>
  );
}

export function SuccessNote({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="status" className="rounded-md border border-[#b9dcc6] bg-[#f1faf4] px-3 py-2 text-sm text-[#1c5a36]">
      {message}
    </p>
  );
}

export function LoadingNote({ label = "Loading…" }: { label?: string }) {
  return (
    <p role="status" className="text-sm text-[#5b6b7c]">
      {label}
    </p>
  );
}

/** Runs one user action at a time and keeps its result visible. */
export function useAction() {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState("");

  async function run(name: string, action: () => Promise<string | void>) {
    setPending(name);
    setError(null);
    setMessage("");
    try {
      setMessage((await action()) ?? "");
      return true;
    } catch (caught) {
      setError(caught);
      return false;
    } finally {
      setPending(null);
    }
  }

  return { pending, error, message, run };
}
