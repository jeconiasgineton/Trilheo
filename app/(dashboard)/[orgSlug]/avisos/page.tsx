import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { listNotifications } from "@/lib/modules/notification/service";
import { AvisosClient } from "./avisos-client";

export const dynamic = "force-dynamic";

export default async function AvisosPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");

  const items = await listNotifications(session.user.organizationId, session.user.id);
  return (
    <AvisosClient
      items={items.map((n) => ({
        id: n.id,
        kind: n.kind,
        message: n.message,
        readAt: n.readAt ? n.readAt.toISOString() : null,
        createdAt: n.createdAt.toISOString(),
      }))}
    />
  );
}
