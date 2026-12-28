"use client";

import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { apiGet } from "@/lib/api/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorNote, LoadingNote } from "@/components/ui/feedback";
import { PageHeader } from "@/components/dashboard/page-header";

export default function AuditPage() {
  const query = useQuery({
    queryKey: ["audit"],
    queryFn: () =>
      apiGet<{
        items: Array<{
          _id: string;
          action: string;
          resourceType: string;
          resourceId?: string;
          actorType: string;
          createdAt: string;
        }>;
      }>("/api/audit"),
  });

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      <PageHeader title="Audit Logs" description="Approvals, publishing, and sign-off events recorded by the system." />
      <ErrorNote error={query.error} />
      {query.isPending ? <LoadingNote label="Loading audit logs…" /> : null}
      <Card>
        <CardHeader>
          <CardTitle>Recent events</CardTitle>
          <CardDescription>The latest 100 recorded actions.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Resource</TableHead>
                <TableHead>Actor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(query.data?.items ?? []).map((item) => (
                <TableRow key={item._id}>
                  <TableCell>{format(new Date(item.createdAt), "d MMM yyyy HH:mm")}</TableCell>
                  <TableCell>{item.action}</TableCell>
                  <TableCell>
                    {item.resourceType}
                    {item.resourceId ? ` · ${item.resourceId}` : ""}
                  </TableCell>
                  <TableCell>{item.actorType}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {query.data && query.data.items.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No audit events have been recorded yet.</p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
