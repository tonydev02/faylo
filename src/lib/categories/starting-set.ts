import type { CategoryIconKey } from "./icons.ts";
import type { CategoryTint } from "./tints.ts";

// #202: the starting set the one-time setup creates (#194). The database owns it: set_up_categories inserts the same rows, and
// tests/category-starting-set.test.mjs fails when the two differ. The order is the one the setup screen shows.
export type StartingParent = {
  name: string;
  kind: "expense" | "income";
  icon: CategoryIconKey;
  tint: CategoryTint;
  subcategories: readonly string[];
};

export const STARTING_SET: readonly StartingParent[] = [
  { name: "Housing & Utilities", kind: "expense", icon: "house", tint: "blue", subcategories: ["Rent", "Water", "Gas", "Electricity", "Internet", "Phone Bill", "Other Housing & Utilities"] },
  { name: "Lifestyle", kind: "expense", icon: "heart", tint: "violet", subcategories: ["Hair & Grooming", "Dating", "Fitness", "Other Lifestyle"] },
  { name: "Shopping", kind: "expense", icon: "bag", tint: "teal", subcategories: ["Gifts", "Daily Essentials", "Clothing & Accessories", "Electronics", "Personal Care", "Household Supplies", "Other Shopping"] },
  { name: "Food & Drinks", kind: "expense", icon: "fork", tint: "green", subcategories: ["Groceries & Cooking", "Breakfast", "Lunch", "Dinner", "Drinks & Cafés", "Snacks & Convenience Food", "Other Food & Drinks"] },
  { name: "Transport", kind: "expense", icon: "train", tint: "blue", subcategories: ["Commuting", "Private Transport", "Business Transport", "Other Transport"] },
  { name: "Entertainment", kind: "expense", icon: "gamepad", tint: "gold", subcategories: ["Tickets & Events", "Games & Top-ups", "Sports & Activities", "Nightlife", "Other Entertainment"] },
  { name: "Education", kind: "expense", icon: "book", tint: "indigo", subcategories: ["Books", "Courses", "Certifications", "Other Education"] },
  { name: "Healthcare", kind: "expense", icon: "pulse", tint: "green", subcategories: ["Medicine", "Health Checkups", "Medical & Dental", "Supplements", "Other Healthcare"] },
  { name: "Travel", kind: "expense", icon: "plane", tint: "clay", subcategories: ["Flights", "Accommodation", "Shopping", "Food & Drinks", "Local Transport", "Tickets & Activities", "Other Travel"] },
  { name: "Subscriptions", kind: "expense", icon: "card", tint: "sky", subcategories: ["AI Tools", "Software & Cloud", "Streaming", "Other Subscriptions"] },
  { name: "Family & Support", kind: "expense", icon: "people", tint: "pink", subcategories: ["Family Allowance", "Family Purchases", "Other Support"] },
  { name: "Employment", kind: "income", icon: "briefcase", tint: "green", subcategories: ["Salary", "Bonus", "Allowances", "Other Employment"] },
  { name: "Side Income", kind: "income", icon: "laptop", tint: "blue", subcategories: ["Freelancing", "Business Income", "Other Side Income"] },
  { name: "Investment Income", kind: "income", icon: "trend", tint: "teal", subcategories: ["Dividends", "Interest", "Other Investment Income"] },
  { name: "Other Income", kind: "income", icon: "gift", tint: "violet", subcategories: ["Gifts Received", "Miscellaneous Income"] },
];
