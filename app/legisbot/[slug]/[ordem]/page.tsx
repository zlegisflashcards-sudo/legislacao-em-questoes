import { AnkiDeepeningClient } from "../anki-deepening-client";

export default async function LegisBotPage({ params, searchParams }: { params: Promise<{ slug: string; ordem: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug, ordem }, query] = await Promise.all([params, searchParams]);
  const recorteId = typeof query.recorte_id === "string" ? query.recorte_id : null;
  return <AnkiDeepeningClient slug={slug} ordem={ordem} questionId="" recorteId={recorteId} />;
}
