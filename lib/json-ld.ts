/**
 * Serialize data for a JSON-LD <script> block (SEC-XSS-01).
 *
 * Plain JSON.stringify is NOT safe inside <script>: a string containing
 * "</script>" terminates the block early and the remainder parses as
 * markup — a stored-XSS hole the moment any JSON-LD field becomes
 * user/CMS-controlled (today the brand/blog/FAQ data is static, so this
 * was latent, not exploitable). Escape the characters that can break
 * out of the script context (<, >, &) plus the JS line separators
 * U+2028/U+2029. The output is still valid JSON: JSON.parse restores
 * the original strings exactly.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
