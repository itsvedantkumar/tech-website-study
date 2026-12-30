// The files of a study: the list that goes in, the facts, pictures and failures that come out.
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Rows of a CSV file as objects; quoted fields may hold commas, quotes and line breaks. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') field += text[++i];
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  const [head, ...body] = rows;
  if (!head) return [];
  head[0] = head[0].replace(/^\ufeff/, "");
  return body.filter((cells) => cells.some(Boolean)).map((cells) => Object.fromEntries(head.map((name, i) => [name, cells[i] ?? ""])));
}

const DOMAIN = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;
/** Domains become folder names and addresses, so nothing else may pass. */
export function checkSites(rows) {
  const seen = new Set();
  return rows.map(({ domain, url }, index) => {
    const where = `sites.csv, row ${index + 2}`;
    if (!DOMAIN.test(domain ?? "") || domain.includes("..")) throw new Error(`${where}: "${domain}" is not a domain`);
    const address = url || `https://${domain}/`;
    if (!/^https?:$/.test(URL.parse(address)?.protocol ?? "")) throw new Error(`${where}: "${url}" is not a web address`);
    if (seen.has(domain)) throw new Error(`${where}: ${domain} is listed twice`);
    seen.add(domain);
    return { domain, url: address };
  });
}

const missing = (error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
};
const cell = (value) => (/[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

export async function openStore(data) {
  const paths = { facts: join(data, "facts"), shots: join(data, "shots"), partial: join(data, "partial"), failures: join(data, "capture-failures.csv") };
  // Whatever a stopped run left half done is taken again from the start.
  await rm(paths.partial, { recursive: true, force: true });
  for (const dir of [paths.facts, paths.shots, paths.partial]) await mkdir(dir, { recursive: true });
  const done = new Set((await readdir(paths.facts)).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)));
  const old = await readFile(paths.failures, "utf8").catch(missing);
  const failures = new Map(parseCsv(old ?? "").map(({ domain, reason }) => [domain, reason]));

  let writing = Promise.resolve();
  const writeFailures = () => {
    writing = writing.then(async () => {
      const text = ["domain,reason", ...[...failures].map((pair) => pair.map(cell).join(","))].join("\n");
      await writeFile(`${paths.failures}.tmp`, `${text}\n`);
      await rename(`${paths.failures}.tmp`, paths.failures);
    });
    return writing;
  };

  return {
    done,
    failures,
    async startShots(domain) {
      const dir = join(paths.partial, domain);
      await rm(dir, { recursive: true, force: true });
      await mkdir(join(dir, "motion"), { recursive: true });
      return dir;
    },
    /** Pictures first, facts last: a facts file means the site is complete. */
    async finish(domain, facts) {
      const target = join(paths.shots, domain);
      await rm(target, { recursive: true, force: true });
      await rename(join(paths.partial, domain), target);
      const file = join(paths.facts, `${domain}.json`);
      await writeFile(`${file}.tmp`, `${JSON.stringify(facts, null, 1)}\n`);
      await rename(`${file}.tmp`, file);
      done.add(domain);
      if (failures.delete(domain)) await writeFailures();
    },
    async fail(domain, reason) {
      await rm(join(paths.partial, domain), { recursive: true, force: true });
      failures.set(domain, reason);
      await writeFailures();
    },
    close: () => rm(paths.partial, { recursive: true, force: true }),
  };
}
