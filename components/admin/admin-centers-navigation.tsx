import Link from "next/link";

type Center = "leis" | "artigos" | "aluno" | "comercial";

export function AdminCentersNavigation({ current, lawSlug }: { current: Center; lawSlug?: string }) {
  const slug = lawSlug && /^[a-z0-9-]+$/.test(lawSlug) ? encodeURIComponent(lawSlug) : "";
  const centers: { id: Center; label: string; href: string }[] = [
    { id: "leis", label: "Leis", href: slug ? `/admin/leis/${slug}` : "/admin/leis" },
    { id: "artigos", label: "Artigo", href: slug ? `/admin/artigos?lei=${slug}` : "/admin/artigos" },
    { id: "aluno", label: "Aluno", href: "/admin/central-aluno" },
    { id: "comercial", label: "Gestão comercial", href: "/admin/comercial" },
  ];
  return <nav aria-label="Atalhos para centrais administrativas" className="mb-5 flex flex-wrap items-center gap-2 text-sm"><span className="mr-1 font-semibold text-slate-500">Centrais:</span>{centers.map((center) => <Link key={center.id} aria-current={center.id === current ? "page" : undefined} className={center.id === current ? "rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 font-bold text-blue-800 hover:bg-blue-100" : "rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-700 hover:border-blue-300 hover:text-blue-700"} href={center.href}>{center.label}</Link>)}</nav>;
}
