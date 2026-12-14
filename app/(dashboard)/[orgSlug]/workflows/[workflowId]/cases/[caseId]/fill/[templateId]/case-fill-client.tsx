"use client";

import { useRouter } from "next/navigation";
import { FillFormClient } from "@/app/(dashboard)/[orgSlug]/forms/[templateId]/fill/fill-form-client";

type Template = React.ComponentProps<typeof FillFormClient>["template"];

/** Preenche um formulário da etapa atual de um caso; ao enviar, volta para o caso. */
export function CaseFillClient({
  orgSlug,
  workflowId,
  taskId,
  template,
  queueOwner,
}: {
  orgSlug: string;
  workflowId: string;
  taskId: string;
  template: Template;
  queueOwner: string;
}) {
  const router = useRouter();
  const caseHref = `/${orgSlug}/workflows/${workflowId}/cases/${taskId}`;
  return (
    <FillFormClient
      orgSlug={orgSlug}
      template={template}
      queueOwner={queueOwner}
      caseMode={{
        kind: "stage",
        taskId,
        backHref: caseHref,
        onSubmitted: () => router.push(caseHref),
      }}
    />
  );
}
