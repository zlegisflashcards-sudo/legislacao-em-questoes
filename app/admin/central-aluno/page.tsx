import Link from "next/link";
import { exigirAdministrador } from "@/lib/admin-auth";
import StudentCenter from "@/components/admin/student-center";
import { AdminCentersNavigation } from "@/components/admin/admin-centers-navigation";
export const dynamic="force-dynamic";
export default async function StudentCenterPage(){await exigirAdministrador();return <main className="admin-shell commercial-admin-shell"><Link className="admin-central-link" href="/admin">← Central Administrativa</Link><AdminCentersNavigation current="aluno"/><StudentCenter/></main>;}
