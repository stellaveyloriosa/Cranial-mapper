import type { Experiment, Sample } from "./types";

const DB = "neurosensex";
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("experiments", { keyPath: "id" });
      r.result.createObjectStore("datasets");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((res, rej) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      }),
  );
}
export const dbListExperiments = () => tx<Experiment[]>("experiments", "readonly", (s) => s.getAll() as IDBRequest<Experiment[]>);
export const dbSaveExperiment = (e: Experiment) => tx("experiments", "readwrite", (s) => s.put(e));
export const dbDeleteExperiment = async (id: string) => {
  await tx("experiments", "readwrite", (s) => s.delete(id));
  await tx("datasets", "readwrite", (s) => s.delete(id));
};
export const dbSaveDataset = (id: string, samples: Sample[]) => tx("datasets", "readwrite", (s) => s.put(samples, id));
export const dbLoadDataset = (id: string) => tx<Sample[] | undefined>("datasets", "readonly", (s) => s.get(id) as IDBRequest<Sample[] | undefined>);
