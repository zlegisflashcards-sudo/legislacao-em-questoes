import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import sanitizeHtml from "sanitize-html";

type Node = { id: number; parent_id: number | null; nome: string; ordem: number };
type Question = { id: string; structure_id: number | null; pergunta: string; resposta: string; justificativa: string | null; assunto?: string | null };

export function groupPdfQuestions(nodes: Node[], questions: Question[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map<number | null, Node[]>();
  for (const node of nodes) {
    const parent = node.parent_id !== null && byId.has(node.parent_id) ? node.parent_id : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(node);
    children.set(parent, siblings);
  }
  for (const siblings of children.values()) siblings.sort((a, b) => a.ordem - b.ordem || a.id - b.id);

  const ordered: Node[] = [];
  const seen = new Set<number>();
  const visit = (roots: Node[]) => {
    const stack = [...roots].reverse();
    while (stack.length) {
      const node = stack.pop()!;
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      ordered.push(node);
      const descendants = children.get(node.id) ?? [];
      for (let index = descendants.length - 1; index >= 0; index--) stack.push(descendants[index]);
    }
  };
  visit(children.get(null) ?? []);
  // Retém questões mesmo se o cadastro trouxer uma hierarquia inválida.
  visit([...nodes].sort((a, b) => a.ordem - b.ordem || a.id - b.id));

  const byStructure = new Map<number, Question[]>();
  const unassigned: Question[] = [];
  for (const question of questions) {
    if (question.structure_id === null || !byId.has(question.structure_id)) {
      unassigned.push(question);
      continue;
    }
    // O vínculo cadastrado já indica o bloco: não promover a um pai.
    const group = byStructure.get(question.structure_id) ?? [];
    group.push(question);
    byStructure.set(question.structure_id, group);
  }
  const groups = ordered.flatMap((node) => {
    const group = byStructure.get(node.id);
    return group?.length ? [{ title: node.nome, questions: group }] : [];
  });
  if (unassigned.length) groups.push({ title: nodes.length ? "Questões sem estrutura" : "Questões da lei", questions: unassigned });
  return groups;
}

function plainText(value: string) {
  return sanitizeHtml(value.replace(/<\s*br\s*\/?\s*>/gi, "\n").replace(/<\s*\/(?:p|div|li|tr|h[1-6])\s*>/gi, "\n"), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#(?:0*39|x0*27);/gi, "'")
    .replace(/\r/g, "").replace(/[\t ]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export async function createQuestionsPdf(title: string, nodes: Node[], questions: Question[]) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = pdf.addPage([595.28, 841.89]);
  let y = 772;
  const left = 48, width = 499, blue = rgb(0.08, 0.29, 0.82), navy = rgb(0.03, 0.13, 0.3), muted = rgb(0.35, 0.42, 0.53);
  const safe = (value: string) => value.replace(/[^\x20-\x7e\xa0-\xff\u20ac\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\n]/g, "?");
  function newPage() { page = pdf.addPage([595.28, 841.89]); y = 772; }
  function ensure(height: number) { if (y - height < 60) newPage(); }
  function line(text: string, font: PDFFont, size: number, color = navy) {
    ensure(size * 1.5);
    page.drawText(text, { x: left, y, size, font, color }); y -= size * 1.5;
  }
  function paragraph(input: string, font: PDFFont = regular, size = 10, color = navy) {
    for (const segment of safe(input).split("\n")) {
      let current = "";
      for (const word of segment.split(/\s+/).filter(Boolean)) {
        const candidate = current ? `${current} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= width) { current = candidate; continue; }
        if (current) line(current, font, size, color);
        current = "";
        for (const char of word) { if (font.widthOfTextAtSize(current + char, size) > width) { line(current, font, size, color); current = ""; } current += char; }
      }
      line(current, font, size, color);
    }
    y -= 6;
  }
  function heading(label: string, text: string) {
    ensure(90);
    line(label.toUpperCase(), bold, 9, blue);
    paragraph(text, bold, 15);
    page.drawLine({ start: { x: left, y: y + 2 }, end: { x: left + width, y: y + 2 }, thickness: 1, color: rgb(.84, .89, .96) });
    y -= 13;
  }
  paragraph("LEGIS FLASHCARDS", bold, 10, blue);
  paragraph("Caderno de questões", bold, 21);
  paragraph(title, regular, 13, muted);
  paragraph(`${questions.length} ${questions.length === 1 ? "questão" : "questões"} · Gabarito comentado após cada bloco`, regular, 9, muted);
  y -= 12;
  const groups = groupPdfQuestions(nodes, questions);
  let number = 0;
  for (const [groupIndex, group] of groups.entries()) {
    if (groupIndex > 0) newPage();
    const start = number;
    heading(`Bloco ${groupIndex + 1} · Questões`, group.title);
    for (const question of group.questions) {
      number++; ensure(65);
      paragraph(`QUESTÃO ${number}`, bold, 9, blue);
      paragraph(plainText(question.pergunta), regular, 10.5);
      paragraph("(   ) Certo             (   ) Errado", bold, 9, muted);
      y -= 7;
    }
    newPage();
    heading("Gabarito comentado", group.title);
    group.questions.forEach((question, index) => {
      ensure(55);
      paragraph(`${start + index + 1}. ${plainText(question.resposta)}`, bold, 10, blue);
      paragraph(question.justificativa ? plainText(question.justificativa) : "Comentário não disponível.", regular, 10);
      const reference = question.assunto ? plainText(question.assunto) : "";
      if (reference) paragraph(`Referência legal: ${reference}`, regular, 9, muted);
      y -= 5;
    });
  }
  const pages = pdf.getPages();
  pages.forEach((pdfPage, index) => {
    pdfPage.drawLine({ start: { x: left, y: 40 }, end: { x: left + width, y: 40 }, thickness: .6, color: rgb(.84, .89, .96) });
    pdfPage.drawText("LEGIS FLASHCARDS", { x: left, y: 25, size: 8, font: bold, color: muted });
    const pageNumber = `${index + 1} / ${pages.length}`;
    pdfPage.drawText(pageNumber, { x: left + width - regular.widthOfTextAtSize(pageNumber, 8), y: 25, size: 8, font: regular, color: muted });
  });
  return pdf.save();
}
