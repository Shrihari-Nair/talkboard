/** "Home, Search" -> ["Home", "Search"] */
export const words = (text: string) => text.split(",").map((w) => w.trim()).filter(Boolean);

/** "4, 7, 5" -> [4, 7, 5]. Anything that is not a number is left out. */
export const numbers = (text: string) => words(text).map(Number).filter(Number.isFinite).slice(0, 24);
