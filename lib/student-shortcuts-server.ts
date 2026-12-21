import "server-only";

import { createSupabaseUserClient, getSupabaseServerClient } from "@/lib/supabase-server";

import { isDirectArticleScopeGranted } from "@/lib/law-question-scope-context";

export const shortcutColors = ["azul", "verde", "lilas", "amarelo", "laranja", "vermelho", "coral", "turquesa"] as const;
export type ShortcutColor = (typeof shortcutColors)[number];
export type StudentShortcut = { leiId: number; slug: string; titulo: string; recorteId: string | null; recorteNome: string | null; cor: ShortcutColor; temAcesso: boolean; produtoHref: string | null };
export type StudentShortcutSelection = { id: string; nome: string; leis: StudentShortcut[] };
export type StudentShortcutsData = { minhaSelecao: StudentShortcutSelection; selecoesProntas: StudentShortcutSelection[]; leisDisponiveis: StudentShortcut[] };

export class StudentShortcutsError extends Error {
  constructor(public status: number, public publicMessage: string) { super(publicMessage); }
}

function tokenFrom(request: Request) {
  const value = request.headers.get("authorization") ?? "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() || null : null;
}

async function authenticatedClient(request: Request) {
  const token = tokenFrom(request);
  if (!token) throw new StudentShortcutsError(401, "Entre na sua conta para acessar seus atalhos.");
  const { data, error } = await getSupabaseServerClient().auth.getUser(token);
  if (error || !data.user) throw new StudentShortcutsError(401, "Sua sessão expirou. Entre novamente.");
  return { client: createSupabaseUserClient(token), userId: data.user.id };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseShortcut(value: unknown, fallbackColor: ShortcutColor = "azul"): StudentShortcut | null {
  const item = record(value);
  const leiId = Number(item?.leiId);
  const cor = shortcutColors.includes(item?.cor as ShortcutColor) ? item?.cor as ShortcutColor : fallbackColor;
  if (!Number.isSafeInteger(leiId) || leiId < 1 || typeof item?.slug !== "string" || !item.slug || typeof item?.titulo !== "string" || !item.titulo || typeof item?.temAcesso !== "boolean") return null;
  return {
    leiId,
    slug: item.slug,
    titulo: item.titulo,
    recorteId: typeof item.recorteId === "string" ? item.recorteId : null,
    recorteNome: typeof item.recorteNome === "string" ? item.recorteNome : null,
    cor,
    temAcesso: item.temAcesso,
    produtoHref: null,
  };
}

function parseSelection(value: unknown, id: string): StudentShortcutSelection {
  const item = record(value);
  return {
    id,
    nome: typeof item?.nome === "string" && item.nome.trim() ? item.nome.trim() : "Minha seleção",
    leis: Array.isArray(item?.leis) ? item.leis.flatMap((law, index) => {
      const parsed = parseShortcut(law, shortcutColors[index % shortcutColors.length]);
      return parsed ? [parsed] : [];
    }) : [],
  };
}

async function withFullScopeNames(data: StudentShortcutsData): Promise<StudentShortcutsData> {
  const selections = [data.minhaSelecao, ...data.selecoesProntas];
  const scopeIds = [...new Set([...selections.flatMap((selection) => selection.leis), ...data.leisDisponiveis].flatMap((law) => law.recorteId ? [law.recorteId] : []))];
  if (!scopeIds.length) return data;
  const db = getSupabaseServerClient();
  const { data: scopes, error } = await db.from("recortes_leis").select("id,nome,nome_exibicao").in("id", scopeIds);
  if (error) return data;
  const labelByScope = new Map((scopes ?? []).map((scope) => [scope.id, typeof scope.nome_exibicao === "string" && scope.nome_exibicao.trim() ? scope.nome_exibicao.trim() : scope.nome]));
  const withNames = (selection: StudentShortcutSelection): StudentShortcutSelection => ({ ...selection, leis: selection.leis.map((law) => law.recorteId ? { ...law, recorteNome: labelByScope.get(law.recorteId) ?? law.recorteNome } : law) });
  return { minhaSelecao: withNames(data.minhaSelecao), selecoesProntas: data.selecoesProntas.map(withNames), leisDisponiveis: data.leisDisponiveis.map((law) => law.recorteId ? { ...law, recorteNome: labelByScope.get(law.recorteId) ?? law.recorteNome } : law) };
}

type ProductLink = { lei_id: number | string; recorte_id: string | null; produtos: { slug?: unknown; ativo?: unknown; tipo_produto?: unknown; ordem?: unknown } | Array<{ slug?: unknown; ativo?: unknown; tipo_produto?: unknown; ordem?: unknown }> | null };

/** Resolve somente a rota comercial pública. Nenhum dado de produto é exposto ao aluno. */
async function withPurchaseLinks(data: StudentShortcutsData): Promise<StudentShortcutsData> {
  const selections = [data.minhaSelecao, ...data.selecoesProntas];
  const shortcuts = [...selections.flatMap((selection) => selection.leis), ...data.leisDisponiveis];
  const lawIds = [...new Set(shortcuts.filter((shortcut) => !shortcut.temAcesso).map((shortcut) => shortcut.leiId))];
  if (!lawIds.length) return data;

  const { data: rawLinks, error } = await getSupabaseServerClient()
    .from("produto_leis")
    .select("lei_id,recorte_id,produtos(slug,ativo,tipo_produto,ordem)")
    .in("lei_id", lawIds);
  if (error) return data;

  const links = (rawLinks ?? []) as ProductLink[];
  function hrefFor(shortcut: StudentShortcut) {
    const candidates = links.flatMap((link) => {
      if (Number(link.lei_id) !== shortcut.leiId) return [];
      const product = Array.isArray(link.produtos) ? link.produtos[0] : link.produtos;
      if (product?.ativo !== true || typeof product.slug !== "string" || !product.slug) return [];
      const scopeRank = link.recorte_id === shortcut.recorteId ? 0 : link.recorte_id === null ? 1 : 2;
      const typeRank = product.tipo_produto === "lei_avulsa" ? 0 : 1;
      const order = typeof product.ordem === "number" && Number.isFinite(product.ordem) ? product.ordem : Number.MAX_SAFE_INTEGER;
      return [{ href: `/leisflashcards/${encodeURIComponent(product.slug)}`, rank: scopeRank * 10 + typeRank, order }];
    });
    candidates.sort((a, b) => a.rank - b.rank || a.order - b.order || a.href.localeCompare(b.href));
    return candidates[0]?.href ?? null;
  }
  const attach = (shortcut: StudentShortcut) => shortcut.temAcesso ? shortcut : { ...shortcut, produtoHref: hrefFor(shortcut) };
  const selectionWithLinks = (selection: StudentShortcutSelection): StudentShortcutSelection => ({ ...selection, leis: selection.leis.map(attach) });
  return { minhaSelecao: selectionWithLinks(data.minhaSelecao), selecoesProntas: data.selecoesProntas.map(selectionWithLinks), leisDisponiveis: data.leisDisponiveis.map(attach) };
}

/** Reflect individual excerpt entitlements without granting the parent law. */
async function withDirectScopeAccess(data: StudentShortcutsData, userId: string): Promise<StudentShortcutsData> {
  const candidates = [data.minhaSelecao, ...data.selecoesProntas].flatMap((selection) => selection.leis)
    .flatMap((law) => !law.temAcesso && law.recorteId ? [law.recorteId] : []);
  if (!candidates.length) return data;
  const db = getSupabaseServerClient();
  const { data: student, error: studentError } = await db.from("alunos").select("id,deve_trocar_senha").eq("user_id", userId).maybeSingle();
  if (studentError || !student?.id || student.deve_trocar_senha === true) return data;
  const ids = [...new Set(candidates)];
  const { data: grants, error: grantError } = await db.from("liberacoes_recortes_alunos")
    .select("lei_id,recorte_id,artigos_filtro").eq("aluno_id", student.id).is("revogada_em", null).in("recorte_id", ids);
  if (grantError || !grants?.length) return data;
  const { data: scopes, error } = await db.from("recortes_leis")
    .select("id,lei_id,artigos_filtro,status_publicacao,leis!inner(ativo,status_publicacao)")
    .in("id", grants.map((grant) => grant.recorte_id)).eq("ativo", true)
    .eq("leis.ativo", true).eq("leis.status_publicacao", "ativa");
  if (error || !scopes?.length) return data;
  const apply = (selection: StudentShortcutSelection) => ({ ...selection, leis: selection.leis.map((law) => {
    if (law.temAcesso || !law.recorteId) return law;
    const scope = scopes.find((row) => row.id === law.recorteId && row.lei_id === law.leiId);
    const matchingGrants = grants.filter((grant) => grant.lei_id === law.leiId);
    return scope && isDirectArticleScopeGranted(matchingGrants, scope) ? { ...law, temAcesso: true } : law;
  }) });
  return { ...data, minhaSelecao: apply(data.minhaSelecao), selecoesProntas: data.selecoesProntas.map(apply) };
}

export async function loadStudentShortcuts(request: Request): Promise<StudentShortcutsData> {
  const { client, userId } = await authenticatedClient(request);
  const { data, error } = await client.rpc("obter_meus_atalhos");
  if (error) throw new StudentShortcutsError(503, "Não foi possível carregar seus atalhos agora.");
  const root = record(data);
  const minhaSelecao = parseSelection(root?.minhaSelecao, "pessoal");
  const selecoesProntas = Array.isArray(root?.selecoesProntas) ? root.selecoesProntas.flatMap((selection) => {
    const item = record(selection);
    if (!item || (typeof item.id !== "string" && typeof item.id !== "number")) return [];
    return [parseSelection(item, String(item.id))];
  }) : [];
  const leisDisponiveis = Array.isArray(root?.leisDisponiveis) ? root.leisDisponiveis.flatMap((law) => {
    const item = record(law);
    const parsed = item ? parseShortcut({ ...item, temAcesso: true }) : null;
    return parsed ? [parsed] : [];
  }) : [];
  const shortcuts = await withDirectScopeAccess({ minhaSelecao, selecoesProntas, leisDisponiveis }, userId);
  return withPurchaseLinks(await withFullScopeNames(shortcuts));
}

export async function setStudentShortcutColor(request: Request, lawId: unknown, color: unknown) {
  if (!Number.isSafeInteger(lawId) || (lawId as number) < 1 || !shortcutColors.includes(color as ShortcutColor)) throw new StudentShortcutsError(400, "Atalho ou cor inválidos.");
  const { client } = await authenticatedClient(request);
  const { error } = await client.rpc("definir_cor_atalho_meu_edital", { p_lei_id: lawId, p_cor: color });
  if (error) throw new StudentShortcutsError(error.code === "42501" ? 403 : 400, "Não foi possível atualizar a cor do atalho.");
}

export function studentShortcutsErrorResponse(error: unknown) {
  const status = error instanceof StudentShortcutsError ? error.status : 500;
  const message = error instanceof StudentShortcutsError ? error.publicMessage : "Não foi possível concluir a operação.";
  return Response.json({ success: false, message }, { status, headers: { "Cache-Control": "private, no-store, max-age=0" } });
}
