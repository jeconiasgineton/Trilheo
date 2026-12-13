import { getServerSession } from "next-auth";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/modules/auth";
import { describeCase, WorkflowError } from "@/lib/modules/workflow/service";
import { CaseClient } from "./case-client";

export default async function CasePage({
  params,
}: {
  params: { orgSlug: string; workflowId: string; caseId: string };
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");

  let view;
  try {
    view = await describeCase(session.user.organizationId, {
      userId: session.user.id,
      role: session.user.role,
    }, params.caseId);
  } catch (err) {
    if (err instanceof WorkflowError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  if (view.workflow.id !== params.workflowId) notFound();

  return (
    <div className="trilheo-page mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <Link href={`/${params.orgSlug}/workflows/${params.workflowId}`} className="text-sm text-muted-foreground transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
        ← {view.workflow.name}
      </Link>
      <CaseClient orgSlug={params.orgSlug} view={view} />
    </div>
  );
}
