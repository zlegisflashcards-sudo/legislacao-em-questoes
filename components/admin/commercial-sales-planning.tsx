"use client";

import { useEffect, useState } from "react";
import type { SalesPlanningData } from "@/lib/commercial-sales-planning";

const monthLabel = (value: string) => {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
};

export function CommercialSalesPlanning({ products }: { products: Array<{ id: string; name: string; type: string }> }) {
  const [months, setMonths] = useState(12);
  const [custom, setCustom] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [dates, setDates] = useState<{ start: string; end: string } | null>(null);
  const [type, setType] = useState("");
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [data, setData] = useState<SalesPlanningData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setData(null);
    const params = new URLSearchParams({ meses: String(months) });
    if (dates) { params.set("inicio", dates.start); params.set("fim", dates.end); }
    if (type) params.set("tipo", type);
    selectedProducts.forEach((id) => params.append("produto", id));
    fetch(`/api/admin/comercial/planejamento?${params}`, { signal: controller.signal }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Não foi possível carregar as vendas.");
      setData(body);
    }).catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Não foi possível carregar as vendas."); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [months, dates, type, selectedProducts]);
  const max = Math.max(1, ...(data?.months.map((item) => item.active + item.other) ?? []));
  const productMax = Math.max(1, ...(data?.products.map((item) => item.count) ?? []));
  return <section className="grid gap-5" aria-label="Planejamento de vendas">
    <header className="commercial-card grid gap-4"><div><p className="text-xs font-black uppercase tracking-wider text-blue-600">Planejamento comercial</p><h2 className="mt-1 text-xl font-black">Visão de vendas</h2><p className="mt-1 text-sm text-slate-600">Acompanhe a evolução e os produtos mais procurados.</p></div>
      <div className="grid gap-4 md:grid-cols-3">
        <label className="grid gap-1 text-sm font-bold text-slate-700">Período<select className="min-h-10 rounded-lg border border-slate-300 bg-white px-3" value={custom ? "custom" : String(months)} onChange={(event) => { if (event.target.value === "custom") setCustom(true); else { setCustom(false); setDates(null); setMonths(Number(event.target.value)); } }}><option value="3">Últimos 3 meses</option><option value="6">Últimos 6 meses</option><option value="12">Últimos 12 meses</option><option value="custom">Datas personalizadas</option></select></label>
        <label className="grid gap-1 text-sm font-bold text-slate-700">Tipo de produto<select className="min-h-10 rounded-lg border border-slate-300 bg-white px-3" value={type} onChange={(event) => setType(event.target.value)}><option value="">Todos os tipos</option><option value="lei_avulsa">Legislação avulsa</option><option value="edital">Edital</option><option value="combo">Combo</option><option value="assinatura">Assinatura</option><option value="outro">Outro</option></select></label>
        <details className="rounded-lg border border-slate-300 bg-white p-3 text-sm"><summary className="cursor-pointer font-bold text-slate-700">Produtos {selectedProducts.length ? `(${selectedProducts.length} selecionados)` : "(todos)"}</summary><div className="mt-3 grid gap-2"><input aria-label="Pesquisar produto" className="min-h-10 rounded-lg border border-slate-300 px-3" placeholder="Pesquisar produto" value={productSearch} onChange={(event) => setProductSearch(event.target.value)} /><div className="grid max-h-48 gap-2 overflow-y-auto">{products.filter((product) => product.name.toLocaleLowerCase("pt-BR").includes(productSearch.toLocaleLowerCase("pt-BR"))).map((product) => <label key={product.id} className="flex items-start gap-2"><input type="checkbox" checked={selectedProducts.includes(product.id)} onChange={(event) => setSelectedProducts((current) => event.target.checked ? [...current, product.id] : current.filter((id) => id !== product.id))} /><span>{product.name}</span></label>)}</div>{selectedProducts.length ? <button type="button" className="text-left font-bold text-blue-700" onClick={() => setSelectedProducts([])}>Limpar seleção</button> : null}</div></details>
      </div>
      {custom ? <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); setDates({ start, end }); }}><label className="grid gap-1 text-sm font-bold text-slate-700">De<input required type="date" className="min-h-10 rounded-lg border border-slate-300 px-3" value={start} onChange={(event) => setStart(event.target.value)} /></label><label className="grid gap-1 text-sm font-bold text-slate-700">Até<input required type="date" min={start} className="min-h-10 rounded-lg border border-slate-300 px-3" value={end} onChange={(event) => setEnd(event.target.value)} /></label><button className="admin-button primary">Aplicar datas</button></form> : null}
    </header>
    {loading ? <p className="commercial-card" role="status">Carregando vendas…</p> : null}
    {error ? <p className="admin-alert error" role="alert">{error}</p> : null}
    {data ? <><div className="grid gap-3 sm:grid-cols-3"><article className="commercial-card"><p className="text-sm font-bold text-slate-600">Vendas com acesso ativo</p><strong className="mt-2 block text-3xl text-blue-700">{data.active}</strong></article><article className="commercial-card"><p className="text-sm font-bold text-slate-600">Cancelamentos, reembolsos e outros</p><strong className="mt-2 block text-3xl text-slate-700">{data.other}</strong></article><article className="commercial-card"><p className="text-sm font-bold text-slate-600">Faturamento</p><strong className="mt-2 block text-lg text-slate-700">Não calculado</strong><p className="mt-1 text-xs text-slate-500">Os registros atuais não têm valores suficientes para uma consolidação confiável.</p></article></div>
      <section className="commercial-card"><h2>Vendas por mês</h2><p className="mt-1 text-sm text-slate-600">Compras registradas na Hotmart, por mês da aquisição. O estado mostrado é o atual.</p><div className="mt-5 grid gap-3" role="list" aria-label="Vendas por mês">{data.months.map((item) => <div key={item.month} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3 text-sm" role="listitem"><span className="font-bold text-slate-600">{monthLabel(item.month)}</span><div className="flex h-5 overflow-hidden rounded bg-slate-100" aria-hidden="true"><span className="bg-blue-600" style={{ width: `${item.active / max * 100}%` }} /><span className="bg-amber-400" style={{ width: `${item.other / max * 100}%` }} /></div><span className="text-right text-xs font-bold text-slate-700">{item.active} ativas{item.other ? ` · ${item.other} outras` : ""}</span></div>)}</div><p className="mt-4 text-xs text-slate-500">Azul: acesso ativo · amarelo: cancelado, reembolsado, solicitação de reembolso ou outro estado.</p></section>
      <section className="commercial-card"><h2>Produtos mais vendidos</h2><p className="mt-1 text-sm text-slate-600">Vendas da Hotmart com acesso atualmente ativo no período.</p>{data.products.length ? <ol className="mt-4 grid gap-3">{data.products.slice(0, 10).map((item) => <li key={item.id} className="grid gap-1"><div className="flex justify-between gap-3 text-sm"><span className="font-bold text-slate-800">{item.name}</span><strong className="shrink-0 text-blue-700">{item.count}</strong></div><div className="h-2 overflow-hidden rounded bg-slate-100" aria-hidden="true"><div className="h-full rounded bg-blue-500" style={{ width: `${item.count / productMax * 100}%` }} /></div></li>)}</ol> : <p className="mt-4 text-sm text-slate-600">Nenhuma venda ativa encontrada neste período.</p>}</section>
      <p className="text-xs leading-5 text-slate-500">Apenas registros de origem Hotmart. Cortesias, migrações e liberações manuais não são contadas como vendas. Meses e datas seguem o horário de Brasília.</p></> : null}
  </section>;
}
