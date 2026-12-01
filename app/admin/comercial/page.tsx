import Link from "next/link";
import { sairAdministrador } from "@/app/admin/actions";
import CommercialAdmin from "@/components/admin/commercial-admin";
import { AdminCentersNavigation } from "@/components/admin/admin-centers-navigation";
import { exigirAdministrador } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminCommercialPage() {
  const administrator = await exigirAdministrador();

  return <main className="admin-shell commercial-admin-shell">
    <Link className="admin-central-link" href="/admin">← Central Administrativa</Link>
    <AdminCentersNavigation current="comercial" />
    <header className="admin-header">
      <div>
        <div className="admin-eyebrow">Administração comercial</div>
        <h1>Gestão comercial</h1>
        <p>Gerencie produtos, aquisições, liberações, tutoriais e auditoria.</p>
      </div>
      <div className="admin-header-actions">
        <span>{administrator.email}</span>
        <form action={sairAdministrador}><button className="admin-button secondary">Sair</button></form>
      </div>
    </header>
    <CommercialAdmin />
  </main>;
}
