import type { LoadedMap, MapMeta } from './types';

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Karttatiedoston lataus epäonnistui (${res.status} ${res.statusText}): ${url}`);
  }
  return (await res.json()) as T;
}

async function fetchBinary(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Karttabinäärin lataus epäonnistui (${res.status} ${res.statusText}): ${url}`);
  }
  return await res.arrayBuffer();
}

function joinUrl(base: string, file: string): string {
  return `${base.replace(/\/+$/, '')}/${file.replace(/^\/+/, '')}`;
}

export async function loadMapPackage(baseUrl: string): Promise<LoadedMap> {
  const meta = await fetchJson<MapMeta>(joinUrl(baseUrl, 'map.json'));
  if (meta.format !== 'hirvijahti-map-v1') {
    throw new Error(`Tuntematon karttapaketin formaatti: ${meta.format}`);
  }

  const [terrainBuffer, elevationBuffer] = await Promise.all([
    fetchBinary(joinUrl(baseUrl, meta.files.terrain)),
    fetchBinary(joinUrl(baseUrl, meta.files.elevation)),
  ]);

  const [nx, ny] = meta.grid;
  const expectedCells = nx * ny;
  if (terrainBuffer.byteLength !== expectedCells) {
    throw new Error(
      `Maastoruudukon koko ei täsmää: odotettiin ${expectedCells} tavua, saatiin ${terrainBuffer.byteLength}.`
    );
  }
  if (elevationBuffer.byteLength !== expectedCells * 2) {
    throw new Error(
      `Korkeusruudukon koko ei täsmää: odotettiin ${expectedCells * 2} tavua, saatiin ${elevationBuffer.byteLength}.`
    );
  }

  return {
    meta,
    terrain: new Uint8Array(terrainBuffer),
    elevationDm: new Uint16Array(elevationBuffer),
    widthM: meta.bounds[1] - meta.bounds[0],
    heightM: meta.bounds[3] - meta.bounds[2],
  };
}
