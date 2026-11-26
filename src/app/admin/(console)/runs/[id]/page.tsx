import { notFound } from "next/navigation";
import { RunView } from "@/components/admin/run-view";
import { runDetail } from "@/lib/server/views";

export const metadata = { title: "Run" };

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await runDetail(id);
  if (!detail) notFound();
  return <RunView detail={detail} />;
}
