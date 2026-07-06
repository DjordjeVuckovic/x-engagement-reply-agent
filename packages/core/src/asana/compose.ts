/**
 * Build an X compose intent link that pre-fills a reply to a status. Empty when
 * either the status id or text is missing (e.g. failure placeholders draft no
 * compose link). Ported from the reference buildXReplyIntentUrl — URLSearchParams
 * encodes spaces as `+`, matching the production pipeline.
 */
export function buildComposeUrl(params: { statusId: string; text: string }): string {
  const statusId = params.statusId.replace(/\r/g, "").trim();
  const text = params.text.replace(/\r/g, "").trim();
  if (!statusId || !text) return "";
  const query = new URLSearchParams({ in_reply_to: statusId, text });
  return `https://twitter.com/intent/tweet?${query.toString()}`;
}
