import mongoose from "mongoose";
import { UserError } from "@/lib/errors";
import { Client } from "@/models/Client";
import { profileFromClient } from "@/lib/clients/profile";
import type { ClientProfile } from "@/types";

export function assertClientId(clientId: string): string {
  if (!mongoose.isValidObjectId(clientId)) {
    throw new UserError("Choose a client", 400);
  }
  return clientId;
}

export async function loadClient(clientId: string) {
  assertClientId(clientId);
  const client = await Client.findById(clientId);
  if (!client) throw new UserError("Client not found", 404);
  return client;
}

export async function loadClientProfile(clientId: string): Promise<ClientProfile> {
  return profileFromClient(await loadClient(clientId));
}

/** A record that belongs to another client is treated as missing. */
export function owned<T>(record: T, message = "Not found"): NonNullable<T> {
  if (record == null) throw new UserError(message, 404);
  return record;
}
