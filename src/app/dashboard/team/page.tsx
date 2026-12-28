"use client";

import Link from "next/link";
import { FormEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Building2,
  KeyRound,
  MoreHorizontal,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Users,
} from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { cn } from "@/lib/utils";

type RoleFilter = "all" | "agency" | "approver";

interface TeamPayload {
  client: {
    id: string;
    name: string;
    active: boolean;
    timezone: string;
    platforms: string[];
    approvers: string[];
  };
  agencyApprovers: string[];
  telegramConfigured: boolean;
}

interface MemberRow {
  id: string;
  role: "agency" | "approver";
  roleLabel: string;
  access: string;
  source: string;
}

export default function TeamPage() {
  const { clientId } = useClient();
  const action = useAction();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [inviteOpen, setInviteOpen] = useState(false);

  const query = useQuery({
    queryKey: ["team", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<TeamPayload>(withClientId("/api/team", clientId)),
  });

  const client = query.data?.client;
  const members = useMemo<MemberRow[]>(() => {
    const agency = (query.data?.agencyApprovers ?? []).map((id) => ({
      id,
      role: "agency" as const,
      roleLabel: "Agency approver",
      access: "All clients",
      source: "Agency Telegram allowlist",
    }));
    const approvers = (client?.approvers ?? [])
      .filter((id) => !(query.data?.agencyApprovers ?? []).includes(id))
      .map((id) => ({
        id,
        role: "approver" as const,
        roleLabel: "Client approver",
        access: "Review · Approve",
        source: client?.name ?? "Client",
      }));
    return [...agency, ...approvers];
  }, [client?.approvers, client?.name, query.data?.agencyApprovers]);

  const visible = members.filter((member) => {
    const matchesRole = role === "all" || member.role === role;
    const haystack = `${member.id} ${member.roleLabel} ${member.access} ${member.source}`.toLowerCase();
    return matchesRole && haystack.includes(search.trim().toLowerCase());
  });

  const activeCount = client?.active ? members.length : 0;
  const stats = [
    { label: "Team Members", value: String(members.length), hint: members.length ? "Telegram approvers" : "No approvers saved", icon: Users, tone: "bg-[#e8f1ff] text-[#2563eb]" },
    { label: "Active Access", value: String(activeCount), hint: client?.active ? "Client workspace active" : "Client workspace paused", icon: ShieldCheck, tone: "bg-[#e9f9ef] text-[#16a34a]" },
    { label: "Roles", value: "2", hint: "Agency · Client approver", icon: KeyRound, tone: "bg-[#f3eefe] text-[#7c3aed]" },
    { label: "Workspace", value: client?.name ?? "—", hint: "Content, research and approvals", icon: Building2, tone: "bg-[#e7f8fb] text-[#0891b2]" },
  ];

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!clientId || !client) return;
    const telegramId = String(new FormData(event.currentTarget).get("telegramId") || "").trim();
    void action.run("invite", async () => {
      if (!/^\d+$/.test(telegramId)) throw new Error("Telegram IDs are numbers.");
      if (client.approvers.includes(telegramId) || (query.data?.agencyApprovers ?? []).includes(telegramId)) {
        throw new Error("That Telegram ID already has access.");
      }
      await apiSend(`/api/clients/${clientId}`, "PATCH", { approvers: [...client.approvers, telegramId] });
      setInviteOpen(false);
      await query.refetch();
      return "Approver added.";
    });
  }

  function removeApprover(id: string) {
    if (!clientId || !client) return;
    void action.run(`remove-${id}`, async () => {
      await apiSend(`/api/clients/${clientId}`, "PATCH", { approvers: client.approvers.filter((item) => item !== id) });
      await query.refetch();
      return "Approver removed.";
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Team & Access</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage Telegram approvers and approval access for {client?.name ?? "this workspace"}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-9 rounded-full px-3" asChild>
            <Link href="/dashboard/approvals">Approval workflow</Link>
          </Button>
          <Button className="h-9 rounded-full bg-[#10284a] px-3 text-white hover:bg-[#0c1f3b]" onClick={() => setInviteOpen(true)}>
            <Plus className="size-3.5" />
            Invite Member
          </Button>
        </div>
      </div>

      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {query.isPending ? <LoadingNote label="Loading team access…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-4">
        {stats.map((card) => (
          <div key={card.label} className="flex items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-3 py-3 shadow-xs dark:border-border dark:bg-card">
            <div className={cn("flex size-10 items-center justify-center rounded-xl", card.tone)}>
              <card.icon className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">{card.label}</div>
              <div className="truncate text-2xl leading-none font-semibold text-[#10284a] dark:text-white">{card.value}</div>
              <div className="mt-1 truncate text-[11px] text-muted-foreground">{card.hint}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid min-w-0 gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_300px]">
        <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3">
            <div className="text-sm font-semibold text-[#10284a] dark:text-white">Team Members</div>
            <div className="text-xs text-muted-foreground">Telegram IDs that can review and approve drafts for this workspace.</div>
          </div>
          <div className="mb-3 flex flex-wrap gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search team members…" className="pl-8" />
            </div>
            <NativeSelect value={role} onChange={(event) => setRole(event.target.value as RoleFilter)} className="w-[160px]">
              <option value="all">All Roles</option>
              <option value="agency">Agency approver</option>
              <option value="approver">Client approver</option>
            </NativeSelect>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Access</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last Active</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((member) => (
                <TableRow key={`${member.role}-${member.id}`}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex size-8 items-center justify-center rounded-full bg-[#10284a] text-[11px] font-semibold text-white">
                        {member.id.slice(-2)}
                      </span>
                      <div>
                        <div className="font-medium text-[#10284a]">Telegram {member.id}</div>
                        <div className="text-xs text-muted-foreground">{member.source}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">{member.roleLabel}</span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{member.access}</TableCell>
                  <TableCell>
                    <span className={cn("text-xs font-medium", client?.active ? "text-emerald-600" : "text-amber-600")}>
                      {client?.active ? "Active" : "Paused"}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">—</TableCell>
                  <TableCell className="text-right">
                    {member.role === "approver" ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${member.id}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => removeApprover(member.id)}>Remove approver</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <span className="text-xs text-muted-foreground">Allowlist</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {query.isSuccess && visible.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              {members.length === 0
                ? "No Telegram approvers are saved for this workspace yet."
                : "No members match that search."}
            </p>
          ) : null}
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Workspace & Approvals</div>
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">Telegram Approvals</div>
                  <div className="text-xs text-muted-foreground">Receive drafts for human review and approval.</div>
                </div>
                <span className={cn("text-xs font-medium", query.data?.telegramConfigured ? "text-emerald-600" : "text-amber-600")}>
                  {query.data?.telegramConfigured ? "Connected" : "Missing"}
                </span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">Approval Workflow</div>
                  <div className="text-xs text-muted-foreground">Draft → Telegram or dashboard review → Approved → Manual publish</div>
                </div>
                <Button variant="outline" className="h-8 rounded-full px-3 text-xs" asChild>
                  <Link href="/dashboard/approvals">Configure</Link>
                </Button>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Roles & Key Permissions</div>
            <ul className="space-y-3 text-sm">
              <li>
                <div className="font-medium text-[#10284a]">Agency approver</div>
                <div className="text-xs text-muted-foreground">Can approve drafts for any client in this workspace.</div>
              </li>
              <li>
                <div className="font-medium text-[#10284a]">Client approver</div>
                <div className="text-xs text-muted-foreground">Can review and approve drafts for {client?.name ?? "this client"} only.</div>
              </li>
            </ul>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
              <Shield className="size-4 text-[#2563eb]" />
              Security & Access
            </div>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li>Dashboard access is local to this workspace. There are no named user accounts.</li>
              <li>Telegram approvals only accept IDs on the agency allowlist or this client’s approver list.</li>
              <li>Publishing still requires human approval before a post can go out.</li>
            </ul>
          </section>
        </aside>
      </div>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="sm:max-w-md">
          <form className="grid gap-4" onSubmit={invite}>
            <DialogHeader>
              <DialogTitle>Invite Member</DialogTitle>
              <DialogDescription>Add a Telegram user ID that can approve drafts for {client?.name ?? "this client"}.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="telegramId">Telegram user ID</Label>
              <Input id="telegramId" name="telegramId" inputMode="numeric" required placeholder="123456789" />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={action.pending !== null}>{action.pending === "invite" ? "Saving…" : "Add approver"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
