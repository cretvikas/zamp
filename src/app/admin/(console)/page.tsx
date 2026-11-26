import { Dashboard } from "@/components/admin/dashboard";
import { dashboard } from "@/lib/server/views";

export const metadata = { title: "Dashboard" };

export default async function AdminPage() {
  return <Dashboard data={await dashboard()} />;
}
