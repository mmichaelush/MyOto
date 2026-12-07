export const maxPurchaseAmount = 10_000_000;

// Parse amounts entered in shekels to integer agorot. Don't accept exponents
// or round input with sub-agora precision.
export function purchaseAmount(input: string): number | null {
  if (!/^(?:\d{1,8}(?:\.\d{1,2})?|\.\d{1,2})$/.test(input)) return null;
  const [whole, fractional = ''] = input.split('.');
  const amount = Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
  return amount <= maxPurchaseAmount * 100 ? amount : null;
}

export function purchaseBudget(
  budget: number,
  expenses: readonly number[],
  asking?: number,
) {
  const extra = expenses.reduce((sum, amount) => sum + amount, 0);
  const forCar = budget - extra;
  const includingAsking = asking === undefined ? null : asking + extra;
  return {
    extra,
    forCar: Math.max(forCar, 0),
    extraShortfall: Math.max(-forCar, 0),
    includingAsking,
    balance: includingAsking === null ? null : budget - includingAsking,
  };
}
