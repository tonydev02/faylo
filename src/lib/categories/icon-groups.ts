import type { CategoryIconKey } from "./icons.ts";

// The icon picker's groups (#199, decision 25 of #194): the approved Categories mockup's twelve groups, in its order.
// Each group is collapsed by default except "Most used", which is open. A key the mockup lists in no group (cup, basket,
// bolt, refund, trend) is added to the nearest group, so every key of the database can be picked.
export type CategoryIconGroup = { id: string; label: string; icons: readonly CategoryIconKey[] };

export const CATEGORY_ICON_GROUPS: readonly CategoryIconGroup[] = [
  {
    id: "most",
    label: "Most used",
    icons: ["house", "heart", "bag", "fork", "train", "gamepad", "book", "pulse", "plane", "card", "people", "wifi", "shopping-basket", "zap", "coffee", "car"],
  },
  {
    id: "food",
    label: "Food & drink",
    icons: ["utensils-crossed", "soup", "croissant", "sandwich", "cookie", "pizza", "beef", "carrot", "apple", "egg-fried", "ice-cream-cone", "wine", "beer", "cup-soda", "salad", "cup"],
  },
  {
    id: "home",
    label: "Home & bills",
    icons: ["droplet", "flame", "wifi", "smartphone", "lightbulb", "sofa", "bed", "key", "plug", "washing-machine", "trash-2", "hammer", "spray-can", "zap", "bolt"],
  },
  {
    id: "shopping",
    label: "Shopping",
    icons: ["shopping-cart", "shopping-basket", "shirt", "gift", "package", "scissors", "glasses", "watch", "gem", "sparkles", "tag", "store", "backpack", "umbrella", "bath", "basket"],
  },
  {
    id: "transport",
    label: "Transport",
    icons: ["car", "bus", "bike", "fuel", "truck", "train-front", "tram-front", "route", "map-pin", "ship", "footprints"],
  },
  {
    id: "travel",
    label: "Travel",
    icons: ["bed-double", "luggage", "map", "compass", "tent", "mountain", "sun", "palmtree", "camera", "globe", "hotel"],
  },
  {
    id: "health",
    label: "Health",
    icons: ["pill", "stethoscope", "activity", "heart-pulse", "hospital", "syringe", "thermometer", "cross", "smile", "eye", "bandage", "dumbbell", "leaf", "flask-conical", "brain"],
  },
  {
    id: "fun",
    label: "Fun & hobbies",
    icons: ["ticket", "music", "guitar", "palette", "film", "popcorn", "trophy", "volleyball", "dices", "party-popper", "headphones", "paintbrush", "drum"],
  },
  {
    id: "learning",
    label: "Learning & work",
    icons: ["book-open", "graduation-cap", "notebook", "pen-tool", "pencil", "presentation", "briefcase", "laptop", "award", "badge-check", "code", "monitor", "printer", "calculator", "library"],
  },
  {
    // #233: "Money" and the account icons are one group. The first row holds the icons an account most often needs.
    id: "money",
    label: "Accounts & money",
    icons: [
      "landmark", "wallet", "credit-card", "piggy-bank", "vault", "coins", "banknote", "people",
      "wallet-cards", "smartphone-nfc", "japanese-yen", "dollar-sign", "euro", "bitcoin", "circle-dollar-sign", "hand-coins",
      "chart-candlestick", "trending-up", "trend", "chart-pie", "percent", "shield", "target", "receipt",
      "handshake", "refund",
    ],
  },
  {
    id: "people",
    label: "People & family",
    icons: ["user", "user-round", "baby", "heart-handshake", "hand-heart", "dog", "cat", "paw-print", "bone", "contact"],
  },
  {
    id: "general",
    label: "General",
    icons: ["ellipsis", "star", "flag", "bookmark", "bell", "calendar", "clock", "bot", "cloud", "tv", "server", "moon", "flower-2"],
  },
];

export const CATEGORY_ICON_MOST_USED_COUNT = 16;
