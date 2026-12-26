"use client";

import { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { apiSend } from "@/lib/api/client";
import { ClientForm, readClientForm } from "@/components/dashboard/client-form";
import { ErrorNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { setSelectedClientId } from "@/components/dashboard/client-context";

export default function NewClientPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const action = useAction();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = readClientForm(new FormData(event.currentTarget));
    void action.run("save", async () => {
      const created = await apiSend<{ _id: string }>("/api/clients", "POST", values);
      setSelectedClientId(created._id);
      await queryClient.invalidateQueries({ queryKey: ["clients"] });
      router.push("/dashboard/clients");
      return "Client created.";
    });
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">New client</h1>
      <ErrorNote error={action.error} />
      <SuccessNote message={action.message} />
      <ClientForm pending={action.pending !== null} onSubmit={onSubmit} />
    </div>
  );
}
