"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { createStudentEmailChangePayload } from "@/lib/admin-student-email-change";
import { isCompositeLawProduct } from "@/lib/product-types";
import { CommercialDataTable as DataTable, CommercialEditForm as EditForm } from "@/components/admin/commercial-admin-ui";
import { LawSearchSelect } from "@/components/law-search-select";
import { CommercialSalesPlanning } from "@/components/admin/commercial-sales-planning";

type Row = Record<string, unknown>;
type PageResult = { items: Row[]; page: number; pages: number; total: number; resumo_acessos?: Row };
type Tab = "materiais" | "produtos" | "aquisicoes" | "liberacoes" | "atualizacoes" | "anki_tutoriais" | "auditoria" | "planejamento";

const TABS: { id: Tab; label: string }[] = [
  { id: "produtos", label: "Produtos" }, { id: "aquisicoes", label: "Aquisições" },
  { id: "liberacoes", label: "Liberações" },
  { id: "anki_tutoriais", label: "Anki e tutoriais" },
  { id: "auditoria", label: "Auditoria" },
  { id: "planejamento", label: "Planejamento" },
];
const UPDATE_TYPES = ["alteracao_legislativa", "nova_versao_flashcards", "novas_questoes", "correcao_questoes", "correcao_flashcards", "melhoria_material", "outro"];
const IMPORTANCE = ["informativa", "recomendada", "essencial"];
const ORIGENS = ["hotmart", "cortesia", "amostra", "premiacao", "migracao", "administrativo"];
const ORIGENS_MANUAIS = ORIGENS.filter((item) => item !== "hotmart");
const ACQUISITION_STATUS_LABELS: Record<string, string> = {
  ativo: "Ativo",
  cancelado: "Cancelado",
  reembolsado: "Reembolsado",
  reembolso_solicitado: "Reembolso solicitado",
};
const text = (value: unknown) => value == null ? "" : String(value);
const object = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const relation = (row: Row, key: string) => object(row[key]);
const date = (value: unknown) => value ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(String(value))) : "—";
function lastAccess(value: unknown) {
  if (!value) return "Nunca entrou";
  const access = new Date(String(value));
  const now = new Date();
  const day = (dateValue: Date) => Date.UTC(dateValue.getFullYear(), dateValue.getMonth(), dateValue.getDate());
  const difference = Math.round((day(now) - day(access)) / 86_400_000);
  const time = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(access);
  if (difference === 0) return `Hoje, ${time}`;
  if (difference === 1) return `Ontem, ${time}`;
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(access);
}
const resourcePath = (resource: Tab) => resource === "anki_tutoriais" ? "anki-tutoriais" : resource;

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Não foi possível concluir a operação.");
  return data;
}

function StudentSearch({ onSelect }: { onSelect: (student: Row) => void }) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function search() {
    if (query.trim().length < 3) return setItems([]);
    setBusy(true); setError("");
    try { setItems((await requestJson(`/api/admin/comercial/alunos?q=${encodeURIComponent(query)}&limit=10`)).items ?? []); }
    catch (caught) { setItems([]); setError(caught instanceof Error ? caught.message : "Não foi possível buscar alunos."); }
    finally { setBusy(false); }
  }
  return <div className="commercial-student-search">
    <label>Buscar aluno por nome, e-mail, telefone ou UUID<input value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    <button type="button" className="admin-button secondary" onClick={search} disabled={busy || query.trim().length < 3}>{busy ? "Buscando…" : "Buscar aluno"}</button>
    {items.length ? <div className="commercial-search-results">{items.map((item) => <button type="button" key={text(item.id)} onClick={() => { onSelect(item); setItems([]); }}>
      <strong>{text(item.nome) || text(item.nome_publico) || "Sem nome"}</strong><span>{text(item.email)} {text(item.telefone) ? `· ${text(item.telefone)}` : ""} · {text(item.id)}</span>
    </button>)}</div> : null}
    {error ? <p className="admin-alert error" role="alert">{error}</p> : null}
  </div>;
}

export default function CommercialAdmin() {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab");
  const [tab, setTab] = useState<Tab>(() => TABS.some((item) => item.id === initialTab) ? initialTab as Tab : "produtos");
  const [result, setResult] = useState<PageResult>({ items: [], page: 1, pages: 1, total: 0 });
  const [laws, setLaws] = useState<Row[]>([]);
  const [materials, setMaterials] = useState<Row[]>([]);
  const [products, setProducts] = useState<Row[]>([]);
  const [query, setQuery] = useState(() => searchParams.get("q") ?? "");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Row | null>(null);
  const [student, setStudent] = useState<Row | null>(null);
  const loadVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setBusy(true); setError("");
    setResult({ items: [], page: 1, pages: 1, total: 0 });
    try {
      const params = new URLSearchParams({ page: String(page), limit: "25" });
      if (query.trim()) params.set("q", query.trim());
      for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
      const next = await requestJson(`/api/admin/comercial/${resourcePath(tab)}?${params}`);
      if (version === loadVersion.current) setResult(next);
    } catch (caught) { if (version === loadVersion.current) setError(caught instanceof Error ? caught.message : "Falha na consulta."); }
    finally { if (version === loadVersion.current) setBusy(false); }
  }, [filters, page, query, tab]);

  const loadReferences = useCallback(async () => {
    try {
      const [lawData, productData, materialData] = await Promise.all([
        requestJson("/api/admin/comercial/leis?limit=50"),
        requestJson("/api/admin/comercial/produtos?limit=50"),
        requestJson("/api/admin/comercial/materiais?limit=50"),
      ]);
      const lawPages = Math.min(Number(lawData.pages ?? 1), 20);
      const productPages = Math.min(Number(productData.pages ?? 1), 20);
      const [remainingLaws, remainingProducts] = await Promise.all([
        Promise.all(Array.from({ length: Math.max(0, lawPages - 1) }, (_, index) => requestJson(`/api/admin/comercial/leis?limit=50&page=${index + 2}`))),
        Promise.all(Array.from({ length: Math.max(0, productPages - 1) }, (_, index) => requestJson(`/api/admin/comercial/produtos?limit=50&page=${index + 2}`))),
      ]);
      setLaws([...(lawData.items ?? []), ...remainingLaws.flatMap((page) => page.items ?? [])]);
      setProducts([...(productData.items ?? []), ...remainingProducts.flatMap((page) => page.items ?? [])]);
      setMaterials(materialData.items ?? []);
    } catch { /* A consulta principal exibira falhas relevantes. */ }
  }, []);

  useEffect(() => { if (tab === "planejamento") { loadVersion.current++; setBusy(false); return; } void load(); }, [load, tab]);
  useEffect(() => { void loadReferences(); }, [loadReferences]);

  async function mutate(resource: Tab, payload: Row, success: string) {
    setBusy(true); setError(""); setMessage("");
    try {
      await requestJson(`/api/admin/comercial/${resourcePath(resource)}`, { method: "POST", body: JSON.stringify(payload) });
      setMessage(success); setEditing(null); await Promise.all([load(), loadReferences()]);
      return true;
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Falha na operação."); return false; }
    finally { setBusy(false); }
  }

  function choose(next: Tab) { setTab(next); setPage(1); setQuery(""); setFilters({}); setEditing(null); setMessage(""); setError(""); }
  function submitSearch(event: FormEvent) { event.preventDefault(); setPage(1); void load(); }
  const selectedProduct = useMemo(() => products.find((item) => text(item.id) === filters.produto_id), [filters.produto_id, products]);
  const selectedProductLawCount = Array.isArray(selectedProduct?.leis) ? selectedProduct.leis.length : 0;
  const lawOptions = useMemo(() => laws.map((law) => ({ id: text(law.id), titulo: text(law.titulo), slug: text(law.slug), codigo: text(law.codigo) })), [laws]);

  return <section className="commercial-admin">
    <nav className="commercial-tabs" aria-label="Seções comerciais">{TABS.map((item) => <button type="button" key={item.id} className={tab === item.id ? "active" : ""} onClick={() => choose(item.id)}>{item.label}</button>)}</nav>
    {message ? <div className="admin-alert success" role="status">{message}</div> : null}
    {error ? <div className="admin-alert error" role="alert">{error}</div> : null}

    {tab !== "planejamento" ? <form className="commercial-toolbar" onSubmit={submitSearch}>
      {tab !== "liberacoes" && tab !== "anki_tutoriais" ? <label>Busca<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filtrar registros" /></label> : null}
      {tab === "materiais" ? <label>Lei<LawSearchSelect options={lawOptions} value={filters.lei_id ?? ""} onChange={(lei_id) => setFilters({ ...filters, lei_id })} emptyLabel="Todas as leis" placeholder="Pesquisar lei…" /></label> : null}
      {tab === "produtos" ? <><label>Tipo<select value={filters.tipo_produto ?? ""} onChange={(event) => setFilters({ ...filters, tipo_produto: event.target.value })}><option value="">Todos os tipos</option>{["lei_avulsa", "combo", "edital", "assinatura", "outro"].map((item) => <option key={item} value={item}>{item.replace("_", " ")}</option>)}</select></label><label>Status<select value={filters.ativo ?? ""} onChange={(event) => setFilters({ ...filters, ativo: event.target.value })}><option value="">Todos os status</option><option value="true">Ativo</option><option value="false">Inativo</option></select></label></> : null}
      {tab === "atualizacoes" ? <><label>Lei<LawSearchSelect options={lawOptions} value={filters.lei_id ?? ""} onChange={(lei_id) => setFilters({ ...filters, lei_id })} emptyLabel="Todas as leis" placeholder="Pesquisar lei…" /></label><label>Tipo<select value={filters.tipo ?? ""} onChange={(event) => setFilters({ ...filters, tipo: event.target.value })}><option value="">Todos</option>{UPDATE_TYPES.map((item) => <option key={item}>{item}</option>)}</select></label><label>Importância<select value={filters.importancia ?? ""} onChange={(event) => setFilters({ ...filters, importancia: event.target.value })}><option value="">Todas</option>{IMPORTANCE.map((item) => <option key={item}>{item}</option>)}</select></label></> : null}
      {tab === "aquisicoes" ? <><label>Status<select value={filters.status ?? ""} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">Todos</option><option value="ativo">Ativo</option><option value="reembolso_solicitado">Reembolso solicitado</option><option value="cancelado">Cancelado</option><option value="reembolsado">Reembolsado</option></select></label><label>Origem<select value={filters.origem ?? ""} onChange={(event) => setFilters({ ...filters, origem: event.target.value })}><option value="">Todas</option>{ORIGENS.map((item) => <option key={item}>{item}</option>)}</select></label></> : null}
      {tab === "auditoria" ? <><label>Ator (UUID)<input value={filters.ator_user_id ?? ""} onChange={(event) => setFilters({ ...filters, ator_user_id: event.target.value })} /></label><label>Ação<input value={filters.acao ?? ""} onChange={(event) => setFilters({ ...filters, acao: event.target.value })} /></label><label>Entidade<input value={filters.entidade ?? ""} onChange={(event) => setFilters({ ...filters, entidade: event.target.value })} /></label><label>De<input type="datetime-local" value={filters.de ?? ""} onChange={(event) => setFilters({ ...filters, de: event.target.value })} /></label><label>Até<input type="datetime-local" value={filters.ate ?? ""} onChange={(event) => setFilters({ ...filters, ate: event.target.value })} /></label></> : null}
      {tab !== "liberacoes" && tab !== "anki_tutoriais" ? <button className="admin-button secondary" disabled={busy}>Filtrar</button> : null}
    </form> : null}

    {tab === "planejamento" ? <CommercialSalesPlanning products={products.map((product) => ({ id: text(product.id), name: text(product.nome), type: text(product.tipo_produto) }))} /> : null}
    {tab === "produtos" ? <ProductPanel rows={result.items} laws={laws} editing={editing} setEditing={setEditing} busy={busy} mutate={mutate} /> : null}
    {tab === "aquisicoes" ? <AcquisitionPanel rows={result.items} student={student} setStudent={(item) => { setStudent(item); setFilters(item ? { ...filters, aluno_id: text(item.id) } : Object.fromEntries(Object.entries(filters).filter(([key]) => key !== "aluno_id"))); setPage(1); }} products={products} filters={filters} setFilters={setFilters} lawCount={selectedProductLawCount} busy={busy} mutate={mutate} /> : null}
    {tab === "liberacoes" ? <ReleasePanel rows={result.items} student={student} setStudent={(item) => { setStudent(item); setFilters(item ? { aluno_id: text(item.id) } : {}); setPage(1); }} laws={laws} busy={busy} mutate={mutate} reload={load} /> : null}
    {tab === "anki_tutoriais" ? <AnkiTutorialsPanel rows={result.items} busy={busy} mutate={mutate} /> : null}
    {tab === "auditoria" ? <AuditPanel rows={result.items} /> : null}
    {busy ? <p className="commercial-loading">Carregando…</p> : null}
    {tab !== "anki_tutoriais" && tab !== "planejamento" ? <footer className="commercial-pagination"><span>{result.total} registro(s)</span><button type="button" disabled={busy || page <= 1} onClick={() => setPage(page - 1)}>Anterior</button><span>{page} / {result.pages}</span><button type="button" disabled={busy || page >= result.pages} onClick={() => setPage(page + 1)}>Próxima</button></footer> : null}
  </section>;
}

type PanelProps = { rows: Row[]; editing: Row | null; setEditing: (row: Row | null) => void; busy: boolean; mutate: (resource: Tab, payload: Row, success: string) => Promise<boolean> };

function StudentsPanel({ laws, products, rows, summary, filter, setFilter }: { laws: Row[]; products: Row[]; rows: Row[]; summary: Row; filter: string; setFilter: (value: string) => void }) {
  const filters = [["todos", "Todos"], ["com_auth", "Com Auth"], ["sem_auth", "Sem Auth"], ["duplicados", "Duplicados"], ["entrou_hoje", "Entrou hoje"], ["ultimos_7_dias", "Últimos 7 dias"], ["ultimos_30_dias", "Últimos 30 dias"], ["nunca_entrou", "Nunca entrou"]] as const;
  return <><section className="commercial-card"><h2>Alunos e Mini-CRM de pós-venda</h2><p>Abra a ficha de um aluno para acompanhar acesso, uso das questões e suporte.</p><h3>Acompanhamento de acesso</h3><div className="commercial-form-actions"><p><strong>Total:</strong> {text(summary.total_alunos)}</p><p><strong>Com Auth:</strong> {text(summary.com_auth)}</p><p><strong>Entraram hoje:</strong> {text(summary.entraram_hoje)}</p><p><strong>Últimos 7 dias:</strong> {text(summary.ultimos_7_dias)}</p><p><strong>Nunca entraram:</strong> {text(summary.nunca_entraram)}</p></div><div className="commercial-form-actions">{filters.map(([value, label]) => <button key={value} type="button" className={`admin-button ${filter === value ? "primary" : "secondary"}`} onClick={() => setFilter(value)}>{label}</button>)}</div><DataTable headers={["Aluno", "Primeiro acesso", "Último acesso", "Logins"]}>{rows.map((row) => <tr key={text(row.id)}><td><strong>{text(row.nome) || "Sem nome"}</strong><small>{text(row.email)}</small></td><td>{date(row.primeiro_acesso_em) === "—" ? "Nunca entrou" : date(row.primeiro_acesso_em)}</td><td>{lastAccess(row.ultimo_acesso_em)}</td><td>{text(row.total_logins) || "0"}</td></tr>)}</DataTable></section><StudentsPanelCore laws={laws} products={products} rows={rows} filter={filter} setFilter={setFilter} /></>;
}

function StudentsPanelCore({ laws, products, rows, filter, setFilter }: { laws: Row[]; products: Row[]; rows: Row[]; filter: string; setFilter: (value: string) => void }) {
  const [student, setStudent] = useState<Row | null>(null);
  const [duplicateRows, setDuplicateRows] = useState<Row[] | null>(null);
  const [provisionalPassword, setProvisionalPassword] = useState("");
  const [deletionSummary, setDeletionSummary] = useState<Row | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("EXCLUIR");
  const [deleteAuth, setDeleteAuth] = useState(true);
  const [emailChange, setEmailChange] = useState<{ email: string; confirmation: string; preview: Row | null; removeEmptyAccount: boolean } | null>(null);
  const [emailChangeError, setEmailChangeError] = useState("");
  async function generateStudentProvisionalPassword() {
    if (!student || !window.confirm(`${text(student.user_id) ? "Gerar senha provisória" : "Criar acesso"} para este aluno? A senha será exibida uma única vez.`)) return;
    setBusy(true); setError(""); setMessage(""); setProvisionalPassword("");
    try {
      const result = await requestJson("/api/admin/comercial/alunos", { method: "POST", body: JSON.stringify({ action: "gerar_senha_provisoria", id: student.id }) });
      setStudent({ ...student, user_id: result.user_id }); setProvisionalPassword(text(result.senha_provisoria)); setMessage("Senha provisória criada. Copie-a agora e entregue-a ao aluno com segurança.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível gerar a senha provisória."); }
    finally { setBusy(false); }
  }
  async function sendStudentAccessEmail() {
    if (!student) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await requestJson("/api/admin/comercial/alunos", { method: "POST", body: JSON.stringify({ action: "enviar_email_acesso", id: student.id, data: {} }) });
      setMessage("E-mail enviado com sucesso.");
    } catch {
      setError("Falha ao enviar e-mail. Consulte o log do servidor.");
    } finally { setBusy(false); }
  }
  async function beginDeleteStudent() {
    if (!student) return;
    setBusy(true); setError(""); setMessage(""); setDeleteConfirmation("EXCLUIR"); setDeleteAuth(Boolean(student.user_id));
    try {
      const summary = await requestJson("/api/admin/comercial/alunos", { method: "POST", body: JSON.stringify({ action: "resumo_exclusao", id: student.id }) });
      setDeletionSummary(summary);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível preparar a exclusão."); }
    finally { setBusy(false); }
  }
  async function deleteStudent() {
    if (!student || !deletionSummary || deleteConfirmation.trim() !== "EXCLUIR") return;
    setBusy(true); setError(""); setMessage("");
    try {
      await requestJson("/api/admin/comercial/alunos", { method: "POST", body: JSON.stringify({ action: "excluir_definitivamente", id: student.id, data: { confirmacao: deleteConfirmation, excluir_auth: deleteAuth } }) });
      setDeletionSummary(null); setStudent(null); setAcquisitions([]); setReleases([]); setMessage("Aluno excluído definitivamente.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "A exclusão definitiva não foi concluída."); }
    finally { setBusy(false); }
  }
  async function mergeStudent(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!student) return; const data=Object.fromEntries(new FormData(event.currentTarget)); const secondary=text(data.secundario); if (!window.confirm(`Confirmar mesclagem?\nSerá mantido: ${text(student.id)}\nSerá removido: ${secondary}`)) return; setBusy(true); try { await requestJson("/api/admin/comercial/alunos", {method:"POST",body:JSON.stringify({action:"mesclar",data:{principal:student.id,secundario:secondary,nome_final:data.nome_final}})}); setMessage("Mesclagem concluída."); } catch(caught){setError(caught instanceof Error?caught.message:"Mesclagem bloqueada.");} finally {setBusy(false);} }
  const [acquisitions, setAcquisitions] = useState<Row[]>([]);
  const [releases, setReleases] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportFilters, setExportFilters] = useState({ lei_id: "", produto_id: "" });
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ email: "" });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const lawOptions = useMemo(() => laws.map((law) => ({ id: text(law.id), titulo: text(law.titulo), slug: text(law.slug), codigo: text(law.codigo) })), [laws]);

  async function selectStudent(nextStudent: Row) {
    setStudent(nextStudent); setAcquisitions([]); setReleases([]); setBusy(true); setError(""); setMessage(""); setEditing(false);
    const alunoId = encodeURIComponent(text(nextStudent.id));
    try {
      const [acquisitionData, releaseData] = await Promise.all([
        requestJson(`/api/admin/comercial/aquisicoes?aluno_id=${alunoId}&limit=50`),
        requestJson(`/api/admin/comercial/liberacoes?aluno_id=${alunoId}&limit=50`),
      ]);
      setAcquisitions(acquisitionData.items ?? []);
      setReleases(releaseData.items ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar os dados do aluno.");
    } finally { setBusy(false); }
  }
  async function viewDuplicates(nextStudent: Row) {
    setBusy(true); setError("");
    try {
      const data = await requestJson(`/api/admin/comercial/alunos?q=${encodeURIComponent(text(nextStudent.email))}&filtro=duplicados&limit=50`);
      setDuplicateRows(data.items ?? []); await selectStudent(nextStudent);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível carregar os duplicados."); setBusy(false); }
  }

  async function exportStudents() {
    setExportBusy(true); setError("");
    try {
      const params = new URLSearchParams({ status: "ativo", limit: "50" });
      if (exportFilters.lei_id) params.set("lei_id", exportFilters.lei_id);
      if (exportFilters.produto_id) params.set("produto_id", exportFilters.produto_id);
      const rows: Row[] = [];
      let currentPage = 1;
      let pages = 1;
      do {
        params.set("page", String(currentPage));
        const data = await requestJson(`/api/admin/comercial/liberacoes?${params}`);
        rows.push(...(data.items ?? []));
        pages = Number(data.pages) || 1;
        currentPage += 1;
      } while (currentPage <= pages);

      const students = new Map<string, Row>();
      for (const row of rows) {
        const aluno = relation(row, "alunos");
        const email = text(aluno.email).trim().toLowerCase();
        if (email && !students.has(email)) students.set(email, aluno);
      }
      const csvCell = (value: unknown) => `"${text(value).replace(/"/g, '""')}"`;
      const csv = `\uFEFFnome;e-mail\r\n${[...students.values()].map((aluno) => `${csvCell(aluno.nome)};${csvCell(aluno.email)}`).join("\r\n")}`;
      const href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = href; link.download = "alunos-acesso-ativo.csv"; link.click();
      URL.revokeObjectURL(href);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível exportar os alunos.");
    } finally { setExportBusy(false); }
  }

  async function saveStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!student) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const data = Object.fromEntries(new FormData(event.currentTarget));
      const nextEmail = text(data.email).trim().toLowerCase();
      const currentEmail = text(student.email).trim().toLowerCase();
      let updatedStudent = student;
      if (nextEmail !== currentEmail) throw new Error("Use “Editar e-mail” para alterar o acesso com confirmação segura.");
      const updated = await requestJson("/api/admin/comercial/alunos", { method: "POST", body: JSON.stringify({ action: "atualizar", id: student.id, data }) });
      setStudent({ ...updatedStudent, ...updated }); setEditing(false); setMessage("Dados do aluno atualizados.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível atualizar os dados do aluno."); }
    finally { setBusy(false); }
  }
  function beginStudentAccessEmailChange() {
    if (!student) return;
    setEmailChange({ email: text(student.email), confirmation: "ALTERAR", preview: null, removeEmptyAccount: false });
    setEmailChangeError("");
  }
  async function previewStudentAccessEmailChange() {
    if (!student || !emailChange) return;
    setBusy(true); setEmailChangeError("");
    try {
      const preview = await requestJson("/api/admin/comercial/alunos", { method: "POST", body: JSON.stringify({ action: "prever_troca_email_acesso", id: student.id, data: { email: emailChange.email } }) });
      setEmailChange({ ...emailChange, preview });
    } catch (caught) { setEmailChangeError(caught instanceof Error ? caught.message : "Não foi possível validar o novo e-mail."); }
    finally { setBusy(false); }
  }
  async function changeStudentAccessEmail() {
    if (!student || !emailChange) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const payload = createStudentEmailChangePayload(text(student.id), emailChange.email, emailChange.confirmation, emailChange.removeEmptyAccount);
      const updated = await requestJson("/api/admin/comercial/alunos", { method: "POST", body: JSON.stringify(payload) });
      setStudent({ ...student, ...updated });
      setEmailChange(null);
      setEmailChangeError("");
      setMessage("E-mail de acesso atualizado com sucesso.");
    }
    catch (caught) { setEmailChangeError(caught instanceof Error ? caught.message : "Não foi possível trocar o e-mail de acesso."); }
    finally { setBusy(false); }
  }

  const productCount = new Set(acquisitions.map((row) => text(row.produto_id)).filter(Boolean)).size;
  const activeLawCount = new Set(releases.filter((row) => row.status === "ativo").map((row) => text(row.lei_id)).filter(Boolean)).size;

  return <><section className="commercial-card">
    <h2>Alunos</h2><p>Use <strong>Abrir Mini-CRM</strong> para visualizar a ficha de pós-venda do aluno.</p>
    <div className="commercial-form-actions">{[["todos","Todos"],["com_auth","Com Auth"],["sem_auth","Sem Auth"],["duplicados","Duplicados"]].map(([value,label]) => <button key={value} type="button" className={`admin-button ${filter===value ? "primary" : "secondary"}`} onClick={() => { setDuplicateRows(null); setFilter(value); }}>{label}</button>)}</div>
    <StudentSearch onSelect={selectStudent} />
    {duplicateRows ? <p>Mostrando {duplicateRows.length} cadastro(s) com o mesmo e-mail normalizado.</p> : null}<div className="student-mobile-cards">{(duplicateRows ?? rows).map((row) => <article key={text(row.id)}><button type="button" onClick={() => void selectStudent(row)}><strong>{text(row.nome) || "Sem nome"} ›</strong><span>Abrir Mini-CRM</span></button><a href={`mailto:${text(row.email)}`}>{text(row.email)}</a>{text(row.telefone) ? <a href={`https://wa.me/${text(row.telefone).replace(/\D/g, "")}`} target="_blank" rel="noreferrer">{text(row.telefone)}</a> : null}<small>{text(row.produtos_ativos)} produto(s) ativo(s) · {row.primeiro_acesso_em ? "já acessou" : "sem primeiro acesso"}</small></article>)}</div><DataTable headers={["Aluno", "Telefone", "UUID", "Auth", "Produtos ativos", "Criado", ""]}>{(duplicateRows ?? rows).map((row) => <tr key={text(row.id)}><td><strong>{text(row.nome) || "Sem nome"}</strong><small>{text(row.email)}</small>{Number(row.duplicados) > 1 ? <p className="admin-alert error">⚠ {text(row.duplicados)} cadastros com este e-mail <button type="button" onClick={() => void viewDuplicates(row)}>Ver duplicados</button></p> : null}</td><td>{text(row.telefone) || "—"}</td><td><small>{text(row.id)}</small></td><td>{text(row.user_id) ? "Sim" : "Não"}</td><td>{text(row.produtos_ativos)}</td><td>{date(row.criado_em)}</td><td><button type="button" className="admin-button primary" onClick={() => void selectStudent(row)}>Abrir Mini-CRM</button></td></tr>)}</DataTable>
    {!student ? <p>Pesquise um aluno por nome ou e-mail para consultar suas aquisições e leis liberadas.</p> : null}
    {busy ? <p className="commercial-loading">Carregando dados do aluno…</p> : null}
    {error ? <div className="admin-alert error" role="alert">{error}</div> : null}
    {message ? <div className="admin-alert success" role="status">{message}</div> : null}
    {student && !busy && !error ? <>
      <div className="commercial-form-grid"><p className="commercial-selection"><strong>Aluno:</strong> {text(student.nome) || text(student.nome_publico) || "Sem nome"} ({text(student.email)})</p><p><strong>Nome público/usuário:</strong> {text(student.nome_publico) || "Não cadastrado"}</p><p><strong>Telefone:</strong> {text(student.telefone) || "Não informado"}</p><p><strong>Status geral:</strong> {activeLawCount ? "Acesso ativo" : "Sem acesso ativo"}</p><p><strong>Produtos adquiridos:</strong> {productCount}</p><p><strong>Leis com acesso ativo:</strong> {activeLawCount}</p><p><strong>UUID:</strong> <small>{text(student.id)}</small></p><button type="button" className="admin-button secondary" disabled={busy} onClick={() => void generateStudentProvisionalPassword()}>{text(student.user_id) ? "Gerar senha provisória" : "Criar acesso"}</button><button type="button" className="admin-button secondary" disabled={busy} onClick={() => void sendStudentAccessEmail()}>Enviar e-mail de acesso</button><button type="button" className="admin-button secondary" onClick={() => { if (!editing) setEditForm({ email: text(student.email) }); setEditing(!editing); }}>{editing ? "Cancelar edição" : "Editar dados"}</button></div>
      <button type="button" className="admin-button secondary" disabled={busy} onClick={beginStudentAccessEmailChange}>Editar e-mail</button>
      {provisionalPassword ? <div className="admin-alert success" role="status"><strong>Senha provisória (copie agora): </strong><code>{provisionalPassword}</code><p>Ela não será exibida novamente após sair desta tela.</p></div> : null}
      {editing ? <form className="commercial-card commercial-form-grid" onSubmit={saveStudent}><h3>Editar dados cadastrais</h3><input name="nome" defaultValue={text(student.nome)} placeholder="Nome" /><input name="email" type="email" value={editForm.email} readOnly aria-readonly="true" placeholder="E-mail" required /><small>Para alterar o e-mail, use “Editar e-mail”.</small><input name="telefone" defaultValue={text(student.telefone)} placeholder="Telefone opcional" /><p><small>UUID e user_id são somente leitura e não são alterados.</small></p><button className="admin-button primary" disabled={busy}>Salvar dados</button></form> : null}
      <form className="commercial-card commercial-form-grid" onSubmit={mergeStudent}><h3>Mesclar cadastros</h3><p>Cadastro principal: <small>{text(student.id)}</small></p><input name="secundario" placeholder="UUID do cadastro secundário" required /><input name="nome_final" defaultValue={text(student.nome)} placeholder="Nome final (opcional)" /><p><small>A confirmação seguinte mostra o UUID mantido e o removido. Mesclagem é bloqueada se houver dois Auth diferentes.</small></p><button className="admin-button secondary" disabled={busy}>Confirmar mesclagem</button></form>
      {Number(student.duplicados) > 1 ? <p className="admin-alert error">Possível cadastro duplicado. Considere mesclar os cadastros antes de excluir.</p> : null}
      <button type="button" className="admin-button danger" disabled={busy} onClick={() => void beginDeleteStudent()}>🗑 Excluir aluno</button>
      {deletionSummary ? <div className="student-delete-modal" role="presentation"><section className="commercial-card commercial-form-grid" role="dialog" aria-modal="true" aria-label="Confirmar exclusão definitiva do aluno"><h3>Excluir definitivamente</h3><p className="commercial-selection"><strong>{text(deletionSummary.nome) || "Sem nome"}</strong><br />{text(deletionSummary.email)}<br /><small>{text(deletionSummary.aluno_id)}</small></p><p><strong>Auth:</strong> {text(deletionSummary.user_id) ? "Será removido" : "Sem conta vinculada"}</p><p><strong>Compras/aquisições:</strong> {text(deletionSummary.compras)} (preservadas sem vínculo pessoal)</p><p><strong>Produtos/liberações:</strong> {text(deletionSummary.produtos)} produto(s) e {text(deletionSummary.liberacoes)} liberação(ões)</p><p><strong>Progresso/primeiro acesso:</strong> {text(deletionSummary.progresso)} progresso(s) e {text(deletionSummary.primeiro_acesso)} registro(s)</p><p className="admin-alert error">Tem certeza que deseja excluir este aluno? Esta ação é permanente e pode remover os dados vinculados a este cadastro.</p>{text(deletionSummary.user_id) ? <label><input type="checkbox" checked={deleteAuth} onChange={(event) => setDeleteAuth(event.target.checked)} /> Excluir também a conta Auth (recomendado)</label> : null}<div className="commercial-form-actions"><button type="button" className="admin-button secondary" disabled={busy} onClick={() => setDeletionSummary(null)}>Cancelar</button><button type="button" className="admin-button danger" disabled={busy || (Boolean(deletionSummary.user_id) && !deleteAuth)} onClick={() => void deleteStudent()}>Excluir definitivamente</button></div></section></div> : null}
      {emailChange && student ? <div className="student-delete-modal" role="presentation"><section className="commercial-card commercial-form-grid" role="dialog" aria-modal="true" aria-label="Alterar e-mail do aluno"><h3>Alterar e-mail do aluno</h3>{!emailChange.preview ? <><p>O campo permanece protegido até a validação server-side de duplicidade.</p><label>Novo e-mail<input type="email" value={emailChange.email} onChange={(event) => setEmailChange({ ...emailChange, email: event.target.value, preview: null })} autoComplete="email" required /></label></> : <><p><strong>De:</strong><br />{text(student.email)}</p><p><strong>Para:</strong><br />{text(emailChange.preview.email)}</p><p>O ID do usuário será mantido e os vínculos do aluno serão preservados.</p>{text(emailChange.preview.status) === "empty_auth" ? <label><input type="checkbox" checked={emailChange.removeEmptyAccount} onChange={(event) => setEmailChange({ ...emailChange, removeEmptyAccount: event.target.checked })} /> Remover a conta sem dados que já utiliza este e-mail.</label> : null}{text(emailChange.preview.status) === "public_conflict" ? <p className="admin-alert error">Este e-mail pertence a outro aluno: {text(object(emailChange.preview.aluno).nome) || "Sem nome"} · {text(object(emailChange.preview.aluno).email)} · UID {text(object(emailChange.preview.aluno).user_id) || "sem Auth"}. Compras: {text(emailChange.preview.compras)} · Progresso: {text(emailChange.preview.progresso)} · Campanhas: {text(emailChange.preview.campanhas)}.</p> : null}{text(emailChange.preview.status) === "auth_with_data" ? <p className="admin-alert error">Este e-mail pertence a outra conta que possui dados vinculados (UID {text(emailChange.preview.user_id)}). A alteração não foi realizada.</p> : null}</>}{emailChangeError ? <p className="admin-alert error" role="alert">{emailChangeError}</p> : null}<div className="commercial-form-actions"><button type="button" className="admin-button secondary" disabled={busy} onClick={() => { setEmailChange(null); setEmailChangeError(""); }}>Cancelar</button>{!emailChange.preview ? <button type="button" className="admin-button primary" disabled={busy || emailChange.email.trim().toLowerCase() === text(student.email).trim().toLowerCase()} onClick={() => void previewStudentAccessEmailChange()}>{busy ? "Validando…" : "Continuar"}</button> : <button type="button" className="admin-button primary" disabled={busy || !["available", "empty_auth"].includes(text(emailChange.preview.status)) || (text(emailChange.preview.status) === "empty_auth" && !emailChange.removeEmptyAccount)} onClick={() => void changeStudentAccessEmail()}>{busy ? "Atualizando…" : "Confirmar alteração"}</button>}</div></section></div> : null}
      <h3>Aquisições</h3>
      {acquisitions.length ? <DataTable headers={["Produto", "Origem", "Data", "Status", "Transação externa"]}>{acquisitions.map((row) => <tr key={text(row.id)}><td>{text(relation(row, "produtos").nome) || "Produto não informado"}</td><td>{text(row.origem)}</td><td>{date(row.adquirida_em)}</td><td>{text(row.status_acesso)}</td><td>{text(row.identificador_externo || row.hotmart_transaction_id) || "—"}</td></tr>)}</DataTable> : <p>Nenhuma aquisição encontrada para este aluno.</p>}
      <h3>Leis liberadas</h3>
      {releases.length ? <DataTable headers={["Lei", "Status", "Produto / compra", "Origem"]}>{releases.map((row) => <tr key={text(row.id)}><td>{text(relation(row, "leis").titulo)}</td><td>{text(row.status)}</td><td>{text(relation(row, "produtos").nome) || text(relation(row, "compras").identificador_externo) || "Liberação manual"}</td><td>{text(row.origem)}</td></tr>)}</DataTable> : <p>Nenhuma lei liberada para este aluno.</p>}
    </> : null}
  </section><section className="commercial-card">
    <div className="commercial-form-grid">
      <h2>Exportar alunos com acesso ativo</h2>
      <label>Lei<LawSearchSelect options={lawOptions} value={exportFilters.lei_id} onChange={(lei_id) => setExportFilters({ ...exportFilters, lei_id })} emptyLabel="Todas as leis" placeholder="Pesquisar lei para exportar…" /></label>
      <label>Produto<select value={exportFilters.produto_id} onChange={(event) => setExportFilters({ ...exportFilters, produto_id: event.target.value })}><option value="">Todos os produtos</option>{products.map((product) => <option key={text(product.id)} value={text(product.id)}>{text(product.nome)}</option>)}</select></label>
      <button type="button" className="admin-button secondary" disabled={exportBusy} onClick={() => void exportStudents()}>{exportBusy ? "Exportando…" : "Exportar CSV"}</button>
    </div>
  </section></>;
}

function ProductPanel({ rows, laws, editing, setEditing, busy, mutate }: PanelProps & { laws: Row[] }) {
  const [view, setView] = useState<"list" | "form">("list");
  const [productType, setProductType] = useState(text(editing?.tipo_produto) || "lei_avulsa");
  const [recordsEnabled, setRecordsEnabled] = useState(Boolean(editing?.records_enabled));
  const [imageUrl, setImageUrl] = useState(text(editing?.imagem_url));
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  useEffect(() => { setProductType(text(editing?.tipo_produto) || "lei_avulsa"); setRecordsEnabled(Boolean(editing?.records_enabled)); setImageUrl(text(editing?.imagem_url)); setImageError(""); }, [editing]);
  async function uploadImage(file: File | null) {
    if (!editing || !file) return;
    setUploadingImage(true); setImageError("");
    try {
      const data = new FormData(); data.set("image", file);
      const response = await fetch(`/api/admin/comercial/produtos/${encodeURIComponent(text(editing.id))}/imagem`, { method: "POST", body: data });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.imagem_url !== "string") throw new Error(typeof result.error === "string" ? result.error : "Não foi possível enviar a imagem.");
      setImageUrl(result.imagem_url); setEditing({ ...editing, imagem_url: result.imagem_url });
    } catch (caught) { setImageError(caught instanceof Error ? caught.message : "Não foi possível enviar a imagem."); }
    finally { setUploadingImage(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget)); if (await mutate("produtos", { action: editing ? "atualizar" : "criar", id: editing?.id, data: { ...data, destaque: data.destaque === "true", records_enabled: data.records_enabled === "true", ordem: Number(data.ordem), ativo: data.ativo === "true" } }, "Produto salvo com sucesso.")) setView("list"); }
  function startNew() { setEditing(null); setView("form"); }
  function startEdit(product: Row) { setEditing(product); setView("form"); }
  function cancelForm() { setEditing(null); setView("list"); }
  return <>{view === "list" ? <section className="commercial-card commercial-products-list"><div className="commercial-panel-heading"><div><h2>Produtos</h2><p>Consulte, filtre e mantenha os produtos cadastrados.</p></div><button type="button" className="admin-button primary" onClick={startNew}>Adicionar produto</button></div><DataTable headers={["Produto", "Tipo", "Leis", "Destaque", "Status", "Ações"]}>{rows.map((row) => <tr key={text(row.id)}><td><strong>{text(row.nome)}</strong><small>{text(row.slug)}</small></td><td>{text(row.tipo_produto)}</td><td>{Array.isArray(row.leis) ? row.leis.length : 0}</td><td>{row.destaque ? "Sim" : "Não"}</td><td>{row.ativo ? "Ativo" : "Inativo"}</td><td><button onClick={() => startEdit(row)}>Editar / composição</button><button disabled={busy} onClick={() => void mutate("produtos", { action: "atualizar", id: row.id, data: { ativo: !row.ativo } }, "Status do produto atualizado.")}>{row.ativo ? "Desativar" : "Ativar"}</button></td></tr>)}</DataTable></section> : <><EditForm key={text(editing?.id) || "new"} title={editing ? "Editar produto" : "Adicionar produto"} onSubmit={submit} onCancel={cancelForm} busy={busy}>
    <input name="nome" defaultValue={text(editing?.nome)} placeholder="Nome" required /><input name="slug" defaultValue={text(editing?.slug)} placeholder="slug-do-produto" required />
    <textarea name="descricao" defaultValue={text(editing?.descricao)} placeholder="Descrição" /><select name="tipo_produto" value={productType} onChange={(event) => setProductType(event.target.value)}>{["lei_avulsa","combo","edital","assinatura","outro"].map((item) => <option key={item}>{item}</option>)}</select>
    <input name="hotmart_url" type="url" defaultValue={text(editing?.hotmart_url)} placeholder="URL Hotmart opcional" /><input name="hotmart_product_id" defaultValue={text(editing?.hotmart_product_id)} placeholder="ID do produto Hotmart" /><label>Preço informativo (R$)<input name="preco" type="number" min="0" max="99999999.99" step="0.01" inputMode="decimal" defaultValue={text(editing?.preco)} placeholder="Ex.: 49,90" /></label><label>URL do vídeo de demonstração<input name="video_demo_url" type="url" defaultValue={text(editing?.video_demo_url)} /></label>
    <label>Destacar na página inicial<select name="destaque" defaultValue={editing?.destaque ? "true" : "false"}><option value="false">Não</option><option value="true">Sim</option></select></label>
    <section className="commercial-settings-group"><h3>Records</h3><p>Ao habilitar, este produto poderá aparecer na Galeria de Records e terá ranking baseado nas leis vinculadas a ele.</p><div><label>Exibir no Records<select name="records_enabled" value={recordsEnabled ? "true" : "false"} onChange={(event) => setRecordsEnabled(event.target.value === "true")}><option value="false">Não</option><option value="true">Sim</option></select></label><label>Imagem do Records<input name="imagem_url" type="url" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} placeholder="https://... ou /imagem.png" /></label>{recordsEnabled && (!editing || !Array.isArray(editing.leis) || editing.leis.length === 0) ? <p className="admin-alert error" role="alert">Este produto está habilitado no Records, mas não possui leis vinculadas para compor o ranking.</p> : null}{editing ? <label>Enviar imagem (PNG, JPEG ou WebP; até 3 MB)<input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploadingImage} onChange={(event) => void uploadImage(event.target.files?.[0] ?? null)} /></label> : <p className="text-sm">Salve o produto primeiro para enviar uma imagem.</p>}{imageUrl ? <img src={imageUrl} alt="Prévia da imagem do Records" className="max-h-40 rounded-xl border border-cyan-200/20 object-cover" /> : null}{imageError ? <p className="admin-alert error" role="alert">{imageError}</p> : null}</div></section>
    <textarea name="observacao_administrativa" defaultValue={text(editing?.observacao_administrativa)} placeholder="Observação administrativa" /><input name="ordem" type="number" min="0" defaultValue={text(editing?.ordem) || "0"} required />
    <select name="ativo" defaultValue={editing?.ativo === false ? "false" : "true"}><option value="true">Ativo</option><option value="false">Inativo</option></select>
    {editing ? <CompositionEditor key={text(editing.id)} product={editing} laws={laws} busy={busy} mutate={mutate} /> : <p className="commercial-selection">Salve o produto primeiro para editar a composição de leis.</p>}
    {editing && productType === "lei_avulsa" && Array.isArray(editing.leis) && editing.leis.some((link) => { const law = laws.find((item) => text(item.id) === text(object(link).lei_id)); return /^legisla.*espec.fic/i.test(text(law?.categoria)); }) ? <ProductUpsells key={text(editing.id)} productId={text(editing.id)} /> : null}
  </EditForm></>}</>;
}

function ProductUpsells({ productId }: { productId: string }) {
  const [candidates, setCandidates] = useState<Array<{ id: string; nome: string; tipo_produto: string; suggested: boolean }>>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("Carregando sugestões…");
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setStatus("Carregando sugestões…"); setLoaded(false);
    fetch(`/api/admin/comercial/produtos/${encodeURIComponent(productId)}/upsells`, { signal: controller.signal }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar os upsells.");
      setCandidates(data.candidates); setSelected(data.selected); setLoaded(true); setStatus("");
    }).catch((error) => { if (!controller.signal.aborted) setStatus(error.message || "Não foi possível carregar os upsells."); });
    return () => controller.abort();
  }, [productId, retry]);
  async function save() {
    setSaving(true); setStatus("");
    try {
      const response = await fetch(`/api/admin/comercial/produtos/${encodeURIComponent(productId)}/upsells`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selected }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível salvar os upsells.");
      setStatus("Upsells salvos. Eles aparecerão na página deste produto.");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Não foi possível salvar os upsells."); }
    finally { setSaving(false); }
  }
  return <section className="commercial-composition"><h3>Upsells: editais e combos</h3><p>Escolha um ou mais produtos para exibir nesta página. Os que incluem esta lei aparecem como sugestões.</p>
    <input aria-label="Pesquisar editais e combos" placeholder="Pesquisar edital ou combo…" value={search} onChange={(event) => setSearch(event.target.value)} />
    {candidates.filter((item) => item.nome.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR").trim())).map((item) => <label key={item.id} className="flex items-center gap-2"><input type="checkbox" checked={selected.includes(item.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} /><span>{item.tipo_produto === "edital" ? "Edital" : "Combo"}: {item.nome}{item.suggested ? " · Sugestão: inclui esta lei" : ""}</span></label>)}
    {!candidates.length && !status ? <p>Nenhum edital ou combo ativo inclui esta lei.</p> : null}
    {status ? <p role="status">{status}</p> : null}{!loaded && status !== "Carregando sugestões…" ? <button type="button" className="admin-button secondary" onClick={() => setRetry((value) => value + 1)}>Tentar novamente</button> : null}<button type="button" className="admin-button primary" disabled={saving || !loaded} onClick={() => void save()}>{saving ? "Salvando…" : "Salvar upsells"}</button>
  </section>;
}

function AnkiTutorialsPanel({ rows, busy, mutate }: { rows: Row[]; busy: boolean; mutate: PanelProps["mutate"] }) {
  const settings = rows[0] ?? {};
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await mutate("anki_tutoriais", { action: "atualizar", data: Object.fromEntries(new FormData(event.currentTarget)) }, "Configuração do Anki e tutoriais salva com sucesso.");
  }
  return <EditForm title="Anki e tutoriais" onSubmit={submit} onCancel={() => undefined} busy={busy}>
    <p>Campos vazios não exibem link ou vídeo.</p>
    <section className="commercial-settings-group"><h3>Aplicativos Anki</h3><p>Links oficiais para acessar ou instalar o Anki em cada plataforma.</p><div>
      <label>Computador — URL do aplicativo<input name="computador_app_url" type="url" defaultValue={text(settings.computador_app_url)} /></label>
      <label>Android — URL do aplicativo<input name="android_app_url" type="url" defaultValue={text(settings.android_app_url)} /></label>
      <label>iOS — URL do aplicativo<input name="ios_app_url" type="url" defaultValue={text(settings.ios_app_url)} /></label>
      <label>Navegador — URL do aplicativo<input name="navegador_app_url" type="url" defaultValue={text(settings.navegador_app_url)} /></label>
    </div></section>
    <section className="commercial-settings-group"><h3>Instalar e configurar o Anki</h3><p>Vídeos para instalar ou acessar o Anki, criar ou configurar a conta e fazer a preparação inicial em cada plataforma.</p><div>
      <label>Computador — URL do tutorial<input name="computador_tutorial_url" type="url" defaultValue={text(settings.computador_tutorial_url)} /></label>
      <label>Android — URL do tutorial<input name="android_tutorial_url" type="url" defaultValue={text(settings.android_tutorial_url)} /></label>
      <label>iOS — URL do tutorial<input name="ios_tutorial_url" type="url" defaultValue={text(settings.ios_tutorial_url)} /></label>
      <label>Navegador — URL do tutorial<input name="navegador_tutorial_url" type="url" defaultValue={text(settings.navegador_tutorial_url)} /></label>
    </div></section>
    <section className="commercial-settings-group"><h3>Baixar e fazer as questões</h3><p>Vídeos para baixar o material, importar os flashcards, configurar questões, responder e sincronizar em cada plataforma.</p><div>
      <label>Computador — vídeo de orientação<input name="computador_estudo_url" type="url" defaultValue={text(settings.computador_estudo_url)} /></label>
      <label>Android — vídeo de orientação<input name="android_estudo_url" type="url" defaultValue={text(settings.android_estudo_url)} /></label>
      <label>iOS — vídeo de orientação<input name="ios_estudo_url" type="url" defaultValue={text(settings.ios_estudo_url)} /></label>
      <label>Navegador — vídeo de orientação<input name="navegador_estudo_url" type="url" defaultValue={text(settings.navegador_estudo_url)} /></label>
    </div></section>
  </EditForm>;
}

function CompositionEditor({ product, laws, busy, mutate }: { product: Row; laws: Row[]; busy: boolean; mutate: PanelProps["mutate"] }) {
  const initial = Array.isArray(product.leis) ? product.leis.map((item) => text(object(item).lei_id)) : [];
  const [selected, setSelected] = useState(initial);
  const [candidate, setCandidate] = useState("");
  const [draggedLawId, setDraggedLawId] = useState<string | null>(null);
  const [scopes, setScopes] = useState<Record<string, Array<{ id: string; nome: string }>>>({});
  const [scopeByLaw, setScopeByLaw] = useState<Record<string, string>>(() => Object.fromEntries((Array.isArray(product.leis) ? product.leis : []).map((item) => { const row = object(item); return [text(row.lei_id), text(object(row.recortes_leis).id)]; })));
  const initialScopeNames = useMemo(() => Object.fromEntries((Array.isArray(product.leis) ? product.leis : []).map((item) => { const row = object(item); return [text(row.lei_id), text(object(row.recortes_leis).nome)]; })), [product.leis]);
  const lawOptions = laws.map((law) => ({ id: text(law.id), titulo: text(law.titulo), slug: text(law.slug), codigo: text(law.codigo) }));
  useEffect(() => { void Promise.all(selected.map(async (lawId) => { const law = laws.find((item) => text(item.id) === lawId); if (!law?.slug) return [lawId, []] as const; const response = await fetch(`/api/admin/questoes?law_slug=${encodeURIComponent(text(law.slug))}&recortes=1`); const body = await response.json().catch(() => ({})); return [lawId, response.ok ? (body.recortes ?? []).map((item: { id: string; nome: string }) => ({ id: item.id, nome: item.nome })) : []] as const; } )).then((entries) => setScopes(Object.fromEntries(entries))).catch(() => undefined); }, [selected, laws]);
  const title = (id: string) => text(laws.find((law) => text(law.id) === id)?.titulo) || `Lei ${id}`;
  const scopeName = (id: string) => (scopes[id] ?? []).find((scope) => scope.id === scopeByLaw[id])?.nome || initialScopeNames[id] || "";
  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= selected.length) return;
    const next = [...selected]; [next[index], next[target]] = [next[target], next[index]]; setSelected(next);
  }
  function moveTo(sourceId: string, targetId: string) {
    if (sourceId === targetId) return;
    setSelected((current) => {
      const sourceIndex = current.indexOf(sourceId);
      const targetIndex = current.indexOf(targetId);
      if (sourceIndex < 0 || targetIndex < 0) return current;
      const next = [...current];
      next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, sourceId);
      return next;
    });
  }
  async function save() {
    await mutate("produtos", { action: "definir_leis", id: product.id, vinculos: selected.map((lei_id) => ({ lei_id: Number(lei_id), recorte_id: scopeByLaw[lei_id] || null, recorte_lei_id: scopeByLaw[lei_id] ? Number(lei_id) : null })) }, "Composição ordenada atualizada.");
  }
  async function reconcile() {
    if (!window.confirm("Sincronizar as liberações das compras ativas deste edital com a composição atual?")) return;
    await mutate("produtos", { action: "sincronizar_liberacoes_editais", id: product.id }, "Liberações de compras ativas sincronizadas.");
  }
  return <section className="commercial-composition">
    <h3>Composição de leis</h3><p>As leis vinculadas ficam visíveis aqui para você revisar, ordenar e ajustar o recorte de cada uma.</p><p>Arraste para ordenar. As setas continuam disponíveis para teclado e celular. Em produtos compostos, novas leis são sincronizadas para compras ativas.</p>
    <div className="commercial-composition-add"><LawSearchSelect options={lawOptions.filter((law) => !selected.includes(text(law.id)))} value={candidate} onChange={setCandidate} emptyLabel="Adicionar lei ao produto" placeholder="Pesquisar lei por título, código ou slug…" className="flex-1" /><button type="button" className="admin-button secondary" disabled={!candidate} onClick={() => { setSelected([...selected, candidate]); setCandidate(""); }}>Adicionar</button></div>
    <ol>{selected.map((id, index) => <li key={id} draggable onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", id); setDraggedLawId(id); }} onDragEnd={() => setDraggedLawId(null)} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDrop={(event) => { event.preventDefault(); moveTo(event.dataTransfer.getData("text/plain") || draggedLawId || "", id); setDraggedLawId(null); }} className={draggedLawId === id ? "is-dragging" : ""}><span><span className="commercial-composition-grip" aria-hidden="true" title="Arraste para reordenar">⠿</span><strong>{title(id)}</strong>{scopeName(id) ? <small className="ml-2 text-slate-600">· {scopeName(id)}</small> : null}<label>Escopo das questões<select value={scopeByLaw[id] || ""} onChange={(event) => setScopeByLaw((current) => ({ ...current, [id]: event.target.value }))}><option value="">Lei completa</option>{(scopes[id] ?? []).map((scope) => <option key={scope.id} value={scope.id}>{scope.nome}</option>)}</select></label></span><div><button type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Mover ${title(id)} para cima`}>↑</button><button type="button" disabled={index === selected.length - 1} onClick={() => move(index, 1)} aria-label={`Mover ${title(id)} para baixo`}>↓</button><button type="button" onClick={() => { setSelected(selected.filter((item) => item !== id)); setScopeByLaw((current) => { const next = { ...current }; delete next[id]; return next; }); }}>Remover</button></div></li>)}</ol>
    <div className="commercial-form-actions"><button type="button" className="admin-button primary" disabled={busy} onClick={() => void save()}>Salvar composição</button>{isCompositeLawProduct(product.tipo_produto) ? <button type="button" className="admin-button secondary" disabled={busy} onClick={() => void reconcile()}>Sincronizar compras ativas</button> : null}</div>
  </section>;
}

function AcquisitionPanel({ rows, student, setStudent, products, filters, setFilters, lawCount, busy, mutate }: { rows: Row[]; student: Row | null; setStudent: (row: Row | null) => void; products: Row[]; filters: Record<string,string>; setFilters: (filters: Record<string,string>) => void; lawCount: number; busy: boolean; mutate: PanelProps["mutate"] }) {
  const [view, setView] = useState<"list" | "register" | "import">("list");
  const productOptions = useMemo(() => products.filter((item) => item.ativo === true).map((item) => ({ id: text(item.id), nome: text(item.nome), slug: text(item.slug) || text(item.slug_opcional), codigo: [text(item.slug_opcional), text(item.hotmart_product_id)].filter(Boolean).join(" ") })), [products]);
  const hasActiveProduct = productOptions.some((item) => item.id === filters.produto_id);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!student) return; const data=Object.fromEntries(new FormData(event.currentTarget)); const product=products.find((item)=>item.ativo === true && text(item.id)===text(data.produto_id)); if (!product) return; if (!window.confirm(`Confirmar aquisição?\nAluno: ${text(student.nome)} (${text(student.email)})\nProduto: ${text(product?.nome)}\nOrigem: ${text(data.origem)}\nLeis liberadas: ${lawCount}`)) return; if (await mutate("aquisicoes", { action:"registrar", data:{ ...data, aluno_id:student.id } }, "Aquisição registrada e liberações criadas.")) { setStudent(null); setView("list"); } }
  async function lifecycle(row: Row, action: string) { if (!window.confirm(`Confirmar ${action} desta aquisição? O histórico será preservado.`)) return; await mutate("aquisicoes", { action, id:row.id }, `Aquisição ${action === "reativar" ? "reativada" : action === "cancelar" ? "cancelada" : action === "solicitar_reembolso" ? "suspensa por pedido de reembolso" : "reembolsada"}.`); }
  if (view === "register") return <section className="commercial-card"><h2>Registrar aquisição</h2><StudentSearch onSelect={setStudent} />{student ? <p className="commercial-selection"><strong>Aluno:</strong> {text(student.nome)} ({text(student.email)})</p> : null}<form className="commercial-form-grid" onSubmit={submit}><div><label htmlFor="acquisition-product-search">Produto</label><LawSearchSelect inputId="acquisition-product-search" name="produto_id" options={productOptions} value={filters.produto_id ?? ""} onChange={(id) => setFilters({...filters, produto_id: id})} emptyLabel="Selecionar produto" placeholder="Pesquisar produto por nome ou código…" clearLabel="Limpar produto selecionado" noResultsLabel="Nenhum produto encontrado." /></div><select name="origem" defaultValue="administrativo">{ORIGENS.map((item)=><option key={item}>{item}</option>)}</select><input name="identificador_externo" placeholder="Identificador externo opcional" /><textarea name="observacao_administrativa" placeholder="Observação administrativa" /><p>Composição atual: <strong>{lawCount} lei(s)</strong>.</p><div className="commercial-form-actions"><button className="admin-button primary" disabled={busy || !student || !hasActiveProduct}>Registrar aquisição</button><button type="button" className="admin-button secondary" onClick={() => { setStudent(null); setView("list"); }}>Cancelar</button></div></form></section>;
  if (view === "import") return <HistoricalHotmartImport onCancel={() => setView("list")} />;
  return <section className="commercial-card commercial-products-list"><div className="commercial-panel-heading"><div><h2>Aquisições</h2><p>Consulte o histórico e registre novas aquisições.</p></div><div className="commercial-form-actions"><button type="button" className="admin-button secondary" onClick={() => setView("import")}>Importar CSV Hotmart</button><button type="button" className="admin-button primary" onClick={() => setView("register")}>Registrar aquisição</button></div></div><DataTable headers={["Aluno", "Produto", "Origem", "Status", "Data", "Ações"]}>{rows.map((row)=><tr key={text(row.id)}><td>{text(relation(row,"alunos").nome)}<small>{text(relation(row,"alunos").email)}</small></td><td>{text(relation(row,"produtos").nome)}</td><td>{text(row.origem)}</td><td>{ACQUISITION_STATUS_LABELS[text(row.status_acesso)] ?? text(row.status_acesso)}</td><td>{date(row.adquirida_em)}</td><td>{row.status_acesso === "ativo" ? <><button disabled={busy} onClick={()=>void lifecycle(row,"solicitar_reembolso")}>Solicitar reembolso</button><button disabled={busy} onClick={()=>void lifecycle(row,"cancelar")}>Cancelar</button><button disabled={busy} onClick={()=>void lifecycle(row,"reembolsar")}>Reembolsar</button></> : <button disabled={busy} onClick={()=>void lifecycle(row,"reativar")}>Reativar histórico</button>}</td></tr>)}</DataTable></section>;
}

function parseCsv(textContent: string) {
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  const firstLine = textContent.slice(0, textContent.search(/\r?\n/));
  const delimiter = firstLine.split(";").length >= firstLine.split(",").length ? ";" : ",";
  for (let index = 0; index < textContent.length; index += 1) {
    const char = textContent[index];
    if (char === '"') { if (quoted && textContent[index + 1] === '"') { cell += char; index += 1; } else quoted = !quoted; }
    else if (!quoted && char === delimiter) { row.push(cell.trim()); cell = ""; }
    else if (!quoted && (char === "\n" || char === "\r")) { if (char === "\r" && textContent[index + 1] === "\n") index += 1; row.push(cell.trim()); if (row.some(Boolean)) rows.push(row); row = []; cell = ""; }
    else cell += char;
  }
  row.push(cell.trim()); if (row.some(Boolean)) rows.push(row);
  return rows;
}

function HistoricalHotmartImport({ onCancel }: { onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<Row | null>(null);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setSummary(null);
    const formData = new FormData(event.currentTarget);
    const dryRun = formData.get("mode") === "preview";
    const file = formData.get("csv");
    if (!(file instanceof File) || !file.size) return setError("Selecione um arquivo CSV.");
    if (file.size > 4 * 1024 * 1024) return setError("O CSV deve ter no máximo 4 MB.");
    const rows = parseCsv(await file.text());
    const normalize = (value: string) => value.replace(/^\uFEFF/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const headers = rows.shift()?.map(normalize) ?? [];
    const field = (names: string[]) => headers.findIndex((header) => names.includes(header));
    const transaction = field(["codigo da transacao", "transacao"]);
    const product = field(["codigo do produto"]);
    const email = field(["e-mail do(a) comprador(a)", "email do(a) comprador(a)", "e-mail", "email"]);
    const name = field(["comprador(a)", "nome"]);
    const phone = field(["telefone"]);
    const dateValue = field(["data da transacao", "data da venda"]);
    const status = field(["status da transacao", "status"]);
    if ([transaction, product, email, dateValue, status].some((index) => index < 0)) return setError("CSV incompatível. Confira os cabeçalhos informados abaixo.");
    const sales = rows.map((row) => ({ transactionId: row[transaction], productCode: row[product], email: row[email], name: name < 0 ? null : row[name], phone: phone < 0 ? null : row[phone], purchasedAt: row[dateValue], status: row[status] }));
    setBusy(true);
    try {
      const totals = { preview: dryRun, processed: 0, imported: 0, ready: 0, studentsCreated: 0, studentsExisting: 0, duplicates: 0, errors: [] as string[] };
      for (let index = 0; index < sales.length; index += 50) {
        const data = await requestJson("/api/admin/comercial/aquisicoes", { method: "POST", body: JSON.stringify({ action: "importar_hotmart_historico", data: { vendas: sales.slice(index, index + 50), dry_run: dryRun } }) });
        totals.processed += Number(data.processed) || 0; totals.imported += Number(data.imported) || 0; totals.ready += Number(data.ready) || 0; totals.studentsCreated += Number(data.studentsCreated) || 0; totals.studentsExisting += Number(data.studentsExisting) || 0; totals.duplicates += Number(data.duplicates) || 0; totals.errors.push(...(Array.isArray(data.errors) ? data.errors : []));
      }
      setSummary(totals);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível importar o CSV."); }
    finally { setBusy(false); }
  }

  return <form className="commercial-card commercial-form-grid" onSubmit={submit}>
    <h2>Importar vendas históricas da Hotmart</h2>
    <p>Envie o Relatório de Vendas CSV da Hotmart. Cabeçalhos aceitos: <strong>Código da transação</strong> (ou Transação), <strong>Código do produto</strong>, <strong>E-mail do(a) Comprador(a)</strong> (ou E-mail), <strong>Data da transação</strong> (ou Data da venda), <strong>Status da transação</strong> (ou Status) e, opcionalmente, <strong>Comprador(a)</strong> (ou Nome).</p>
    <input name="csv" type="file" accept=".csv,text/csv" required />
    <div className="commercial-form-actions"><button name="mode" value="preview" className="admin-button secondary" disabled={busy}>Pré-visualizar</button><button name="mode" value="import" className="admin-button primary" disabled={busy}>{busy ? "Processando…" : "Importar CSV"}</button><button type="button" className="admin-button secondary" disabled={busy} onClick={onCancel}>Cancelar</button></div>
    {error ? <div className="admin-alert error" role="alert">{error}</div> : null}
    {summary ? <div className="admin-alert success" role="status"><strong>{summary.preview ? "Pré-visualização concluída. Nenhum dado foi gravado." : "Importação concluída."}</strong><small>Processadas: {text(summary.processed)} · {summary.preview ? "Prontas para importar" : "Importadas"}: {text(summary.preview ? summary.ready : summary.imported)} · Alunos {summary.preview ? "a criar" : "criados"}: {text(summary.studentsCreated)} · Alunos existentes: {text(summary.studentsExisting)} · Duplicidades: {text(summary.duplicates)} · Erros: {Array.isArray(summary.errors) ? summary.errors.length : 0}</small>{Array.isArray(summary.errors) && summary.errors.length ? <details><summary>Ver motivos dos erros</summary><ul>{summary.errors.map((item, index) => <li key={index}>{text(item)}</li>)}</ul></details> : null}</div> : null}
  </form>;
}

function ReleasePanel({ rows, student, setStudent, laws, busy, mutate, reload }: { rows: Row[]; student: Row|null; setStudent:(row:Row|null)=>void; laws:Row[]; busy:boolean; mutate:PanelProps["mutate"]; reload:()=>Promise<void> }) {
  const [view, setView] = useState<"list" | "grant">("list");
  const [lawId, setLawId] = useState("");
  const lawOptions = laws.map((law) => ({ id: text(law.id), titulo: text(law.titulo), slug: text(law.slug), codigo: text(law.codigo) }));
  useEffect(()=>{ if(student) void reload(); },[student,reload]);
  async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();if(!student)return;const data=Object.fromEntries(new FormData(event.currentTarget));if(await mutate("liberacoes",{action:"conceder",data:{...data,aluno_id:student.id,lei_id:Number(lawId)}},"Lei concedida manualmente.")){setLawId("");setStudent(null);setView("list");}}
  async function revoke(row:Row){if(!window.confirm("Revogar somente esta fonte de acesso? O histórico será preservado."))return;await mutate("liberacoes",{action:"revogar",id:row.id,data:{motivo:"Revogação administrativa"}},"Liberação revogada.");}
  if (view === "grant") return <section className="commercial-card"><h2>Conceder lei manualmente</h2><StudentSearch onSelect={setStudent}/>{student?<><p className="commercial-selection"><strong>Aluno:</strong> {text(student.nome)} ({text(student.email)})</p><form className="commercial-form-grid" onSubmit={submit}><LawSearchSelect name="lei_id" options={lawOptions} value={lawId} onChange={setLawId} emptyLabel="Selecionar lei para liberar" placeholder="Pesquisar lei por título, código ou slug…"/><select name="origem" defaultValue="administrativo">{ORIGENS_MANUAIS.map((item)=><option key={item}>{item}</option>)}</select><input name="motivo" placeholder="Motivo"/><div className="commercial-form-actions"><button className="admin-button primary" disabled={busy || !lawId}>Conceder lei</button><button type="button" className="admin-button secondary" onClick={() => { setStudent(null); setLawId(""); setView("list"); }}>Cancelar</button></div></form></>:<button type="button" className="admin-button secondary" onClick={() => setView("list")}>Cancelar</button>}</section>;
  return <section className="commercial-card commercial-products-list"><div className="commercial-panel-heading"><div><h2>Liberações</h2><p>Consulte as fontes de acesso e conceda leis manualmente.</p></div><button type="button" className="admin-button primary" onClick={() => setView("grant")}>Conceder lei</button></div><DataTable headers={["Lei","Fonte","Status","Concedida","Outras fontes","Ações"]}>{rows.map((row)=><tr key={text(row.id)}><td>{text(relation(row,"leis").titulo)}</td><td>{text(row.origem)}<small>{text(relation(row,"produtos").nome)}</small></td><td>{text(row.status)}</td><td>{date(row.concedida_em)}</td><td>{Number(row.outras_fontes_ativas||0)>0?`${text(row.outras_fontes_ativas)} ativa(s)`:"Nenhuma"}</td><td>{row.status==="ativo"?<button disabled={busy} onClick={()=>void revoke(row)}>Revogar esta fonte</button>:"—"}</td></tr>)}</DataTable></section>;
}

const optionalNumber = (value: FormDataEntryValue | undefined) => value == null || value === "" ? null : Number(value);

function EditorialUpdatesPanel({ rows, laws, lawOptions, materials, editing, setEditing, busy, mutate }: PanelProps & { laws: Row[]; lawOptions: Array<{ id: string; titulo: string; slug: string; codigo: string }>; materials: Row[] }) {
  const [lawId, setLawId] = useState(text(editing?.lei_id));
  useEffect(() => setLawId(text(editing?.lei_id)), [editing]);
  const lawMaterials = materials.filter((item) => !lawId || text(item.lei_id) === lawId);
  const flashcardMaterials = materials.filter((item) => item.tipo === "flashcards");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = Object.fromEntries(new FormData(event.currentTarget));
    const data: Row = {
      ...raw,
      ...(editing ? {} : { lei_id: Number(raw.lei_id) }),
      material_lei_id: raw.material_lei_id ? Number(raw.material_lei_id) : null,
      visivel_aluno: raw.visivel_aluno === "true",
      visivel_catalogo: raw.visivel_catalogo === "true",
    };
    for (const key of ["quantidade_flashcards_anterior","quantidade_flashcards_nova","quantidade_questoes_adicionadas","quantidade_questoes_corrigidas","quantidade_flashcards_revisados"]) data[key] = optionalNumber(raw[key]);
    await mutate("atualizacoes", { action: editing ? "atualizar" : "criar", id: editing?.id, data }, "Atualização editorial salva.");
  }
  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = Object.fromEntries(new FormData(event.currentTarget));
    if (!window.confirm("Publicar a nova versão completa? A URL e a versão vigentes serão substituídas atomicamente; não haverá pacote incremental.")) return;
    await mutate("atualizacoes", { action: "publicar_versao", data: {
      ...raw,
      material_lei_id: Number(raw.material_lei_id),
      nova_quantidade_itens: Number(raw.nova_quantidade_itens),
      quantidade_questoes_adicionadas: optionalNumber(raw.quantidade_questoes_adicionadas),
      quantidade_questoes_corrigidas: optionalNumber(raw.quantidade_questoes_corrigidas),
      quantidade_flashcards_revisados: optionalNumber(raw.quantidade_flashcards_revisados),
      visivel_aluno: raw.visivel_aluno === "true",
      visivel_catalogo: raw.visivel_catalogo === "true",
    } }, "Nova versão completa publicada e registrada no histórico.");
  }
  async function hide(row: Row) {
    if (!window.confirm("Ocultar esta atualização do aluno e do catálogo? O registro e a auditoria serão preservados.")) return;
    await mutate("atualizacoes", { action: "ocultar", id: row.id }, "Atualização ocultada sem exclusão do histórico.");
  }
  return <>
    <EditForm key={text(editing?.id) || "new-update"} title={editing ? "Editar atualização editorial" : "Registrar atualização editorial"} onSubmit={submit} onCancel={() => setEditing(null)} busy={busy}>
      {!editing ? <LawSearchSelect name="lei_id" options={lawOptions} value={lawId} onChange={setLawId} emptyLabel="Selecionar lei da atualização" placeholder="Pesquisar lei por título, código ou slug…" /> : <p><strong>Lei:</strong> {text(relation(editing,"leis").titulo)}</p>}
      <label>Material relacionado<select name="material_lei_id" defaultValue={text(editing?.material_lei_id)}><option value="">Nenhum</option>{lawMaterials.map((item) => <option key={text(item.id)} value={text(item.id)}>{text(item.titulo)} ({text(item.tipo)})</option>)}</select></label>
      <label>Tipo<select name="tipo" defaultValue={text(editing?.tipo) || "melhoria_material"}>{UPDATE_TYPES.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Importância<select name="importancia" defaultValue={text(editing?.importancia) || "informativa"}>{IMPORTANCE.map((item) => <option key={item}>{item}</option>)}</select></label>
      <input name="titulo" defaultValue={text(editing?.titulo)} placeholder="Título da atualização" required /><textarea name="descricao_resumida" defaultValue={text(editing?.descricao_resumida)} placeholder="Descrição resumida" />
      <input name="referencia_normativa" defaultValue={text(editing?.referencia_normativa)} placeholder="Norma relacionada" /><label>Data da norma<input name="data_referencia_normativa" type="date" defaultValue={text(editing?.data_referencia_normativa)} /></label>
      <input name="versao_anterior" defaultValue={text(editing?.versao_anterior)} placeholder="Versão anterior" /><input name="versao_nova" defaultValue={text(editing?.versao_nova)} placeholder="Nova versão" />
      <input name="quantidade_flashcards_anterior" type="number" min="0" defaultValue={text(editing?.quantidade_flashcards_anterior)} placeholder="Flashcards anteriores" /><input name="quantidade_flashcards_nova" type="number" min="0" defaultValue={text(editing?.quantidade_flashcards_nova)} placeholder="Flashcards atuais" />
      <input name="quantidade_questoes_adicionadas" type="number" min="0" defaultValue={text(editing?.quantidade_questoes_adicionadas)} placeholder="Questões adicionadas" /><input name="quantidade_questoes_corrigidas" type="number" min="0" defaultValue={text(editing?.quantidade_questoes_corrigidas)} placeholder="Questões corrigidas" /><input name="quantidade_flashcards_revisados" type="number" min="0" defaultValue={text(editing?.quantidade_flashcards_revisados)} placeholder="Flashcards revisados" />
      <label>Visível ao aluno<select name="visivel_aluno" defaultValue={editing?.visivel_aluno === false ? "false" : "true"}><option value="true">Sim</option><option value="false">Não</option></select></label><label>Visível no catálogo<select name="visivel_catalogo" defaultValue={editing?.visivel_catalogo === true ? "true" : "false"}><option value="false">Não</option><option value="true">Sim</option></select></label>
      <label>Data de publicação<input name="data_publicacao" type="datetime-local" defaultValue={text(editing?.data_publicacao).slice(0,16)} /></label><textarea name="observacao_interna" defaultValue={text(editing?.observacao_interna)} placeholder="Observação interna — nunca exposta ao aluno ou catálogo" />
    </EditForm>
    <form className="commercial-card commercial-form-grid" onSubmit={publish}>
      <h2>Publicar nova versão completa de flashcards</h2><p>Substitui o arquivo oficial vigente e registra histórico e auditoria na mesma transação. Não cria pacote incremental, GUID ou merge de deck.</p>
      <select name="material_lei_id" required defaultValue=""><option value="" disabled>Selecione o material de flashcards</option>{flashcardMaterials.map((item) => <option key={text(item.id)} value={text(item.id)}>{text(relation(item,"leis").titulo)} — {text(item.titulo)}</option>)}</select>
      <input name="nova_url_externa" type="url" placeholder="Nova URL administrativa do arquivo completo" required /><input name="nova_versao" placeholder="Nova versão" required /><input name="nova_quantidade_itens" type="number" min="0" placeholder="Nova quantidade de flashcards" required />
      <label>Revisado em<input name="revisado_em" type="date" required /></label><label>Publicado em<input name="publicado_em" type="date" required /></label><select name="tipo_atualizacao" defaultValue="nova_versao_flashcards">{UPDATE_TYPES.map((item) => <option key={item}>{item}</option>)}</select><select name="importancia" defaultValue="recomendada">{IMPORTANCE.map((item) => <option key={item}>{item}</option>)}</select>
      <input name="titulo" placeholder="Título da atualização" required /><textarea name="descricao_resumida" placeholder="Descrição resumida" /><input name="referencia_normativa" placeholder="Norma relacionada" /><input name="data_referencia_normativa" type="date" />
      <input name="quantidade_questoes_adicionadas" type="number" min="0" placeholder="Questões adicionadas" /><input name="quantidade_questoes_corrigidas" type="number" min="0" placeholder="Questões corrigidas" /><input name="quantidade_flashcards_revisados" type="number" min="0" placeholder="Flashcards revisados" />
      <select name="visivel_aluno" defaultValue="true"><option value="true">Visível ao aluno</option><option value="false">Oculto do aluno</option></select><select name="visivel_catalogo" defaultValue="false"><option value="false">Oculto do catálogo</option><option value="true">Visível no catálogo</option></select><textarea name="observacao_interna" placeholder="Observação interna" />
      <button className="admin-button primary" disabled={busy}>Publicar versão completa</button>
    </form>
    <DataTable headers={["Atualização", "Lei / material", "Importância", "Visibilidade", "Publicação", "Ações"]}>{rows.map((row) => <tr key={text(row.id)}><td><strong>{text(row.titulo)}</strong><small>{text(row.tipo)}</small></td><td>{text(relation(row,"leis").titulo)}<small>{text(relation(row,"materiais_leis").titulo)}</small></td><td>{text(row.importancia)}</td><td>Aluno: {row.visivel_aluno ? "sim" : "não"}<small>Catálogo: {row.visivel_catalogo ? "sim" : "não"}</small></td><td>{date(row.data_publicacao || row.created_at)}</td><td><button onClick={() => setEditing(row)}>Editar</button><button disabled={busy || (!row.visivel_aluno && !row.visivel_catalogo)} onClick={() => void hide(row)}>Ocultar</button></td></tr>)}</DataTable>
  </>;
}

function AuditPanel({rows}:{rows:Row[]}){return <DataTable headers={["Data","Ator","Ação","Entidade","Detalhes"]}>{rows.map((row)=><tr key={text(row.id)}><td>{date(row.created_at)}</td><td>{text(row.ator_user_id)||"Sistema"}</td><td>{text(row.acao)}</td><td>{text(row.entidade)}<small>{text(row.entidade_id)}</small></td><td><details><summary>Ver alterações</summary><pre>{JSON.stringify({anterior:row.estado_anterior,posterior:row.estado_posterior,detalhes:row.detalhes},null,2)}</pre></details></td></tr>)}</DataTable>}
