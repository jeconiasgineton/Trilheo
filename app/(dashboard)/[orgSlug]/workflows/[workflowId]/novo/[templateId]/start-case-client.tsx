"use client";

import { useRouter } from "next/navigation";
import { FillFormClient } from "@/app/(dashboard)/[orgSlug]/forms/[templateId]/fill/fill-form-client";

type Template = React.ComponentProps<typeof FillFormClient>["template"];

/** Abre o formulário da primeira etapa; ao enviar, cria o caso e vai para a tela dele. */
export function StartCaseClient({
  orgSlug,
  workflowId,
  template,
  queueOwner,
}: {
  orgSlug: string;
  workflowId: string;
  template: Template;
  queueOwner: string;
}) {
  const router = useRouter();
  return (
    <FillFormClient
      orgSlug={orgSlug}
      template={template}
      queueOwner={queueOwner}
      caseMode={{
        kind: "start",
        workflowId,
        backHref: `/${orgSlug}/workflows/${workflowId}`,
        onStarted: (caseId) => router.push(`/${orgSlug}/workflows/${workflowId}/cases/${caseId}`),
      }}
    />
  );
}
