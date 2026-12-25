// The types the Add transaction drawer offers (#133), in the mockup's order. The value is the ?create= URL parameter.
export const CREATE_TYPE_OPTIONS = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "settlement", label: "Card payment" },
  { value: "transfer", label: "Transfer" },
  { value: "adjustment", label: "Adjustment" },
] as const;

export type CreateTypeValue = typeof CREATE_TYPE_OPTIONS[number]["value"];
