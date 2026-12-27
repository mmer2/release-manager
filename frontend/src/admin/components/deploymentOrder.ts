const MAX = 999;

export const DEPLOYMENT_ORDER_MESSAGE =
  "Enter a whole number from 1 to 999, or leave it empty.";

/** The number typed, null for an empty box, undefined for anything the server would refuse. */
export function parseDeploymentOrder(text: string): number | null | undefined {
  const typed = text.trim();
  if (!typed) return null;
  // Digits only: Number() would also take "1e2", "0x1" and "1.0".
  if (!/^\d+$/.test(typed)) return undefined;
  const order = Number(typed);
  return order >= 1 && order <= MAX ? order : undefined;
}
