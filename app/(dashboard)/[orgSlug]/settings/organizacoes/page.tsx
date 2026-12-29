import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { can } from "@/lib/modules/permissions";
import { listMyOrganizations } from "@/lib/modules/organization/service";
import { OrganizationsClient } from "./organizations-client";

export default async function OrganizationsPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  const organizations = await listMyOrganizations(session.user.id);
  return (
    <OrganizationsClient
      activeId={session.user.organizationId}
      organizations={organizations}
      canRename={can(session.user.role, "organization:update")}
    />
  );
}
