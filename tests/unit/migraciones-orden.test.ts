// Drizzle aplica una migración solo si su `when` es mayor que el de la última
// aplicada: una fecha fuera de orden se salta EN SILENCIO en una base viva.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const { entries } = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
  entries: { idx: number; when: number; tag: string }[];
};

describe("orden de las migraciones", () => {
  it("cada `when` es mayor que el anterior", () => {
    const desordenadas = entries.filter((e, i) => i > 0 && e.when <= entries[i - 1]!.when);
    expect(desordenadas.map((e) => e.tag)).toEqual([]);
  });

  it("la 0034 queda antes de la primera migración del original posterior a 2.5.1", () => {
    // 0026_cuenta_de_mensajes de la 2.6.0. Si la nuestra fuera posterior, al
    // fusionar el original sus migraciones se saltarían en producción.
    const propia = entries.find((e) => e.tag === "0034_invitation_created_at");
    expect(propia!.when).toBeLessThan(1793222749562);
  });
});
