import { legalHtmlToPlainText } from "./legisbot-community";
import { sanitizeLegalHtmlCore } from "./legisbot/sanitize-legal-html-core";

/**
 * A data usada para o LegisCast representa alteração de conteúdo, não
 * alteração de HTML. Compara o texto legível, preservando palavras, números,
 * sinais, acentos e ordem. Não normaliza anos nem remove negações.
 */
export function normalizeLegiscastLegalText(html: string | null | undefined) {
  return legalHtmlToPlainText(sanitizeLegalHtmlCore(html ?? ""))
    .normalize("NFC")
    .replace(/[\u200B\uFEFF\u00AD]/gu, "")
    .replace(/\s+([,.;:!?])/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
}

export function hasLegiscastLegalTextChange(
  previousHtml: string | null | undefined,
  nextHtml: string,
  editorialOnly = false,
) {
  // Uma reorganização ou anotação, expressamente declarada pelo editor,
  // não representa mudança jurídica. O padrão é conservador: se o texto
  // legível mudou, a faixa deve ser conferida.
  return !editorialOnly &&
    normalizeLegiscastLegalText(previousHtml) !== normalizeLegiscastLegalText(nextHtml);
}
