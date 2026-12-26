"use client";

import { FormEvent, Suspense, use } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { ClientForm, readClientForm, type ClientFormValues } from "@/components/dashboard/client-form";
import { SocialConnect } from "@/components/dashboard/social-connect";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";

export default function EditClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["client", id],
    queryFn: () => apiGet<ClientFormValues & { name: string }>(`/api/clients/${id}`),
  });
  const action = useAction();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = readClientForm(new FormData(event.currentTarget));
    void action.run("save", async () => {
      await apiSend(`/api/clients/${id}`, "PATCH", values);
      await query.refetch();
      await queryClient.invalidateQueries({ queryKey: ["clients"] });
      return "Client saved.";
    });
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{query.data?.name ?? "Client"}</h1>
      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {query.isPending ? <LoadingNote /> : null}
      {query.data ? <ClientForm initial={query.data} pending={action.pending !== null} onSubmit={onSubmit} /> : null}
      <Suspense>
        <SocialConnect clientId={id} />
      </Suspense>
    </div>
  );
}
