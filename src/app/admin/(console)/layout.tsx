import { AdminHeader } from "@/components/admin/chrome";
import { adminOpen, requireAdmin } from "@/lib/server/auth";
import { emailIsReal } from "@/lib/server/comms";
import { hasModel } from "@/lib/server/llm";
import { all } from "@/lib/server/db";

export const dynamic = "force-dynamic";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  const rows = await all<{ id: string; ref: string; form: string }>(
    `SELECT id, ref, form FROM submissions s WHERE attempt = (SELECT MAX(attempt) FROM submissions x WHERE x.ref = s.ref) ORDER BY updated_at DESC LIMIT 200`,
  );
  const vendors = rows.map((r) => ({ id: r.id, ref: r.ref, name: (JSON.parse(r.form).legalName as string) || r.ref }));
  return (
    <div className="min-h-screen">
      <AdminHeader vendors={vendors} simulated={{ model: !hasModel(), email: !emailIsReal() }} open={adminOpen()} />
      <main id="main">{children}</main>
    </div>
  );
}
