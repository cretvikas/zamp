import { COUNTRIES } from "@/lib/engine/config";
import { listMaster } from "@/lib/server/repo";

export const metadata = { title: "Vendor master" };

export default async function VendorsPage() {
  const vendors = await listMaster();
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-6 md:px-8">
      <h1 className="font-display text-[28px]">Vendor master</h1>
      <p className="mt-1 text-ink-2">Approved vendors. Duplicate and bank-change checks compare every new submission against this list.</p>
      <div className="mt-4 overflow-x-auto rounded-xl border bg-surface">
        <table className="w-full min-w-[760px] text-[13px]">
          <thead>
            <tr className="border-b text-left text-xs text-ink-3">
              <th scope="col" className="px-4 py-2 font-medium">Vendor</th>
              <th scope="col" className="px-2 py-2 font-medium">Tax ID</th>
              <th scope="col" className="px-2 py-2 font-medium">Bank account</th>
              <th scope="col" className="px-4 py-2 font-medium">Contact on file</th>
            </tr>
          </thead>
          <tbody>
            {vendors.map((v) => (
              <tr key={v.id} className="border-b last:border-0">
                <td className="px-4 py-2"><span className="font-medium">{v.legalName}</span><span className="block text-xs text-ink-3">{COUNTRIES[v.country].label}</span></td>
                <td className="tnum px-2 py-2 font-mono text-xs">{v.taxId}</td>
                <td className="tnum px-2 py-2 font-mono text-xs">{v.accountNumber}<span className="block font-sans text-ink-3">{v.bankName}</span></td>
                <td className="px-4 py-2">{v.contactName}<span className="tnum block font-mono text-xs text-ink-3">{v.contactPhone || v.contactEmail}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
