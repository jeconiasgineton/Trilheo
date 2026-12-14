import { redirect } from "next/navigation";

/** Workflows vivem dentro dos espaços do workspace. */
export default function WorkflowsIndexPage({ params }: { params: { orgSlug: string } }) {
  redirect(`/${params.orgSlug}/workspace`);
}
