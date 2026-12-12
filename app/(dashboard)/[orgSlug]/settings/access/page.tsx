import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { listOrganizationMembers } from "@/lib/modules/auth/service";
import { listAreas, listGroups } from "@/lib/modules/access/service";
import { can } from "@/lib/modules/permissions";
import { AccessAdminClient } from "./access-admin-client";

export default async function AccessPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  if (!can(session.user.role, "group:manage")) notFound();

  const organizationId = session.user.organizationId;
  const [areas, groups, members] = await Promise.all([
    listAreas(organizationId),
    listGroups(organizationId),
    listOrganizationMembers(organizationId),
  ]);

  return (
    <AccessAdminClient
      areas={areas.map((a) => ({
        id: a.id,
        name: a.name,
        parentId: a.parentId,
        groupCount: a._count.groups,
        childCount: a._count.children,
        templateCount: a._count.templates,
      }))}
      groups={groups.map((g) => ({
        id: g.id,
        name: g.name,
        areaId: g.areaId,
        areaName: g.area.name,
        memberIds: g.members.map((m) => m.userId),
      }))}
      members={members.map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email }))}
    />
  );
}
