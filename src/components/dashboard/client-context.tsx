"use client";

import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api/client";

export interface ClientOption {
  _id: string;
  name: string;
  active: boolean;
  timezone: string;
  generationHour?: number;
  generationMinute?: number;
  platforms?: string[];
  approvers?: string[];
}

const KEY = "cs_client_id";
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readStored() {
  return localStorage.getItem(KEY) ?? "";
}

export function setSelectedClientId(id: string) {
  localStorage.setItem(KEY, id);
  emit();
}

const ClientContext = createContext<{ clientId: string; clients: ClientOption[]; ready: boolean }>({
  clientId: "",
  clients: [],
  ready: false,
});

export function ClientProvider({ children }: { children: ReactNode }) {
  const stored = useSyncExternalStore(subscribe, readStored, () => "");
  const query = useQuery({
    queryKey: ["clients"],
    queryFn: () => apiGet<ClientOption[]>("/api/clients"),
  });
  const clients = useMemo(() => query.data ?? [], [query.data]);
  const clientId = clients.some((client) => client._id === stored) ? stored : (clients[0]?._id ?? "");

  return (
    <ClientContext.Provider value={{ clientId, clients, ready: query.isSuccess }}>{children}</ClientContext.Provider>
  );
}

export function useClient() {
  return useContext(ClientContext);
}

export function withClientId(path: string, clientId: string) {
  const join = path.includes("?") ? "&" : "?";
  return `${path}${join}clientId=${encodeURIComponent(clientId)}`;
}
