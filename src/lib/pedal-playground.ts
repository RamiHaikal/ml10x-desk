export const PLAYGROUND_CATALOG_URL =
  "https://raw.githubusercontent.com/PedalPlayground/pedalplayground/master/public/data/pedals.json";

const IMAGE_ROOT =
  "https://cdn.jsdelivr.net/gh/PedalPlayground/pedalplayground@master/public/images/pedals/";

export function playgroundImageUrl(filename: string) {
  return `${IMAGE_ROOT}${encodeURIComponent(filename)}`;
}

export function playgroundPedal(record: unknown) {
  if (!record || typeof record !== "object") return null;
  const entry = record as { Brand?: unknown; Name?: unknown; Image?: unknown };
  if (typeof entry.Name !== "string" || typeof entry.Image !== "string") return null;
  const name = entry.Name.trim();
  const imageName = entry.Image.trim();
  if (!name || !imageName) return null;
  return {
    id: `playground:${imageName}`,
    brand: typeof entry.Brand === "string" ? entry.Brand.trim() : "",
    name,
    image: playgroundImageUrl(imageName),
  };
}

export function playgroundCatalog(records: unknown) {
  if (!Array.isArray(records)) return [];
  return records.flatMap((record) => {
    const pedal = playgroundPedal(record);
    return pedal ? [pedal] : [];
  });
}

let catalog: Promise<ReturnType<typeof playgroundCatalog>> | null = null;

export function loadPlaygroundCatalog() {
  if (typeof window === "undefined") return Promise.resolve([]);
  catalog ??= fetch(PLAYGROUND_CATALOG_URL)
    .then((response) => {
      if (!response.ok) throw new Error("Pedal Playground did not answer.");
      return response.json() as Promise<unknown>;
    })
    .then(playgroundCatalog)
    .catch((error: unknown) => {
      catalog = null;
      throw error;
    });
  return catalog;
}
