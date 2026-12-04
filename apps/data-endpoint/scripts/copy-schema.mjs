// Copies the subgraph schema into public/, where Vercel serves it as
// /schema.graphql. The copy is gitignored: apps/data-api/schema.graphql is
// the only source.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, "../../data-api/schema.graphql");
const target = resolve(here, "../public/schema.graphql");

mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);
console.log("copied apps/data-api/schema.graphql to public/schema.graphql");
