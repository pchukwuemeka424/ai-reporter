"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api/client";
import { Card, CardTitle } from "@/components/ui/card";
import { ErrorNote, LoadingNote } from "@/components/ui/feedback";

export default function ClientsPage() {
  const query = useQuery({
    queryKey: ["clients"],
    queryFn: () =>
      apiGet<Array<{ _id: string; name: string; timezone: string; active: boolean; platforms: string[] }>>("/api/clients"),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Clients</h1>
        <Link className="rounded-md bg-[#0f2744] px-3 py-2 text-sm text-white" href="/dashboard/clients/new">
          New client
        </Link>
      </div>
      <ErrorNote error={query.error} />
      {query.isPending ? <LoadingNote /> : null}
      <Card>
        <CardTitle>All clients</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {(query.data ?? []).map((client) => (
            <li key={client._id}>
              <Link className="font-medium underline" href={`/dashboard/clients/${client._id}`}>
                {client.name}
              </Link>
              <span className="text-[#5b6b7c]">
                {" "}
                · {client.timezone} · {client.platforms.join(", ")} · {client.active ? "active" : "paused"}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
