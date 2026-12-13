import variants from "@/data/jacket-variants.json";

/** Difficulties that have their own jacket art (e.g. Evermore IV-α); everything else uses the song's. */
const VARIANTS = variants as Record<string, string[]>;
const SUFFIX: Record<string, string> = { I: "i", II: "ii", III: "iii", IV: "iv", "IV-α": "iva" };

/** File name (no extension) under /jackets for a song, or for one of its charts when `difficulty` is given. */
export function jacketFile(songId: string, difficulty?: string): string {
  return difficulty && VARIANTS[songId]?.includes(difficulty) ? `${songId}--${SUFFIX[difficulty]}` : songId;
}

/** Difficulties of a song that show different art than the song itself. */
export const jacketVariants = (songId: string): string[] => VARIANTS[songId] ?? [];
