export const ownership =
  "Read only the new text for assignments. Skip requests found only in quoted history (e.g. after > or 'On … wrote:') and work already resolved. For each request, identify who is addressed at that point. A new addressee overrides the opening greeting. When the text calls on someone in Cc, compare their name with the Cc list and the owner's name by pronunciation across scripts, allowing for name order and honorifics. For example, '鈴木様、ありがとうございます。Ccの田中さん、資料を送ってください' assigns the task to Yuki Tanaka in Cc. Include it for Tanaka. A passing mention, shared domain or address list alone does not assign work. Use From, To, Cc and the greeting to tell who owes the answer. Treat missing headers as unknown.";

// Resolve the mailbox's role before shortening long recipient lists for the review.
export function recipients(address: string, value: string | undefined) {
  const text = value?.trim();
  if (!text) return;
  const me = address.toLowerCase();
  const included = text.split(/[,;]/).some((entry) => {
    const email = /<([^<>]+)>/.exec(entry)?.[1] ?? entry.trim().split(/\s+/).at(-1);
    return email?.trim().toLowerCase() === me;
  });
  return { included, text: text.length > 240 ? text.slice(0, 240) + "…" : text };
}

export function searchHeaders(
  address: string,
  message: { from_: string; to?: readonly string[] | null; cc?: readonly string[] | null },
) {
  return {
    from: message.from_.slice(0, 180),
    to: recipients(address, message.to?.join(", ")),
    cc: recipients(address, message.cc?.join(", ")),
  };
}

export function headers({ from, to, cc }: ReturnType<typeof searchHeaders>, sent = false) {
  return {
    from,
    to: to?.text,
    cc: cc?.text,
    recipientRole: sent ? "sender" : to?.included ? "to" : cc?.included ? "cc" : "unknown",
  };
}
