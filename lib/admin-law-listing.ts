export const ADMIN_LAW_CONFERENCE_FILTERS = ["todas", "para_conferir", "conferida"] as const;
export type AdminLawConferenceFilter = (typeof ADMIN_LAW_CONFERENCE_FILTERS)[number];

export function adminLawConferenceFilter(value: string | undefined): AdminLawConferenceFilter {
  return ADMIN_LAW_CONFERENCE_FILTERS.includes(value as AdminLawConferenceFilter) ? value as AdminLawConferenceFilter : "todas";
}

export function adminLawConferenceStatus(value: AdminLawConferenceFilter) {
  return value === "conferida" ? "conferido" : value === "para_conferir" ? "para_conferir" : null;
}

export function adminLawCategoryRank(category: unknown): number {
  const value = String(category ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  if (value.startsWith("constituic")) return 0;
  if (value.startsWith("codigo")) return 1;
  if (value.startsWith("tratad") || value.startsWith("direito internacional")) return 2;
  if (value.startsWith("legislac") && value.includes("especific")) return 4;
  if (value.startsWith("legislac") || value.startsWith("lei")) return 3;
  return 5;
}

export function compareAdminLaws(a: { categoria?: unknown; ordem?: unknown; titulo: string; id: number }, b: { categoria?: unknown; ordem?: unknown; titulo: string; id: number }) {
  const order = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
  return adminLawCategoryRank(a.categoria) - adminLawCategoryRank(b.categoria)
    || order(a.ordem) - order(b.ordem)
    || a.titulo.localeCompare(b.titulo, "pt-BR", { sensitivity: "base" })
    || a.id - b.id;
}
