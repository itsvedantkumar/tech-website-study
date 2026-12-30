#!/usr/bin/env node
// Takes the pictures and measures the facts of every site in DATA/sites.csv.
// Usage: node study/capture.mjs --data <dir> [--limit N] [--only a.com,b.com] [--jobs 4] [--retry-failed]
// Stop it at any time; the next run goes on with the sites that are left.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { SiteFailure, captureSite } from "./lib/capture-site.mjs";
import { checkSites, openStore, parseCsv } from "./lib/store.mjs";

const SITE_LIMIT = 60_000;
// More browsers at once run a 16 GB machine out of memory, and then most sites time out.
const JOBS = 4;
// Starting is the heaviest moment of a browser; all at once they make every first page time out.
const START_GAP = 2000;
// The headless shell: half the memory of the full browser, and it ends with this process even after a hard kill.
// It draws WebGL in software unless told to use the graphics card, which then takes a minute per page.
const LAUNCH = { args: ["--mute-audio", "--enable-gpu", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])] };

let nextStart = 0;
/** One browser per worker: a site that hangs or crashes takes only its own browser with it. */
async function startBrowser() {
  const now = Date.now();
  const at = Math.max(now, nextStart);
  nextStart = at + START_GAP;
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  const server = await chromium.launchServer(LAUNCH);
  const browser = await chromium.connect(server.wsEndpoint());
  return { browser, kill: () => server.kill() };
}

async function tryOnce(worker, site, store, siteLimit) {
  const dir = await store.startShots(site.domain);
  worker.current ??= await startBrowser();
  let timer;
  const deadline = Date.now() + siteLimit;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new SiteFailure(`timeout: not finished within ${siteLimit / 1000} s`, true)), siteLimit);
  });
  const work = captureSite(worker.current.browser, site, dir, deadline);
  // After a timeout the work fails as well, when its browser goes; that failure is expected.
  work.catch(() => { });
  try {
    return await Promise.race([work, late]);
  } catch (error) {
    // Asking a stuck page to close can hang too, so the whole browser goes.
    await worker.current.kill();
    worker.current = null;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function captureWithRetry(worker, site, store, siteLimit) {
  for (let attempt = 1; ; attempt++) {
    try {
      const facts = await tryOnce(worker, site, store, siteLimit);
      await store.finish(site.domain, facts);
      return { seconds: facts.seconds, notes: facts.notes };
    } catch (error) {
      // A full disk or a missing browser is not the site's fault and would fail every site the same way.
      if (error.code === "ENOSPC" || /Executable doesn't exist/.test(error.message)) throw error;
      const reason = error instanceof SiteFailure ? error.message : `error: ${error.message.split("\n")[0]}`;
      const again = error instanceof SiteFailure ? error.retry : true;
      if (again && attempt === 1) continue;
      await store.fail(site.domain, reason);
      return { reason };
    }
  }
}

/** Captures every site not finished yet. @returns {Promise<{captured: number, failed: number, skipped: number}>} */
export async function captureAll(sites, data, { jobs = JOBS, retryFailed = false, siteLimit = SITE_LIMIT, log = console.log } = {}) {
  const store = await openStore(data);
  const queue = sites.filter(({ domain }) => !store.done.has(domain) && (retryFailed || !store.failures.has(domain)));
  const total = queue.length;
  const result = { captured: 0, failed: 0, skipped: sites.length - total };
  log(`${total} to capture, ${result.skipped} already finished or failed before`);
  const started = Date.now();
  const run = async () => {
    const worker = { current: null };
    try {
      for (let site = queue.shift(); site; site = queue.shift()) {
        const { reason, seconds, notes } = await captureWithRetry(worker, site, store, siteLimit);
        reason ? result.failed++ : result.captured++;
        const count = result.captured + result.failed;
        const left = Math.round((((Date.now() - started) / count) * (total - count)) / 60_000);
        log(`${count}/${total} ${site.domain} ${reason ? `FAILED ${reason}` : `${seconds} s${notes.length ? ` (${notes.join("; ")})` : ""}`}, about ${left} min left`);
      }
    } finally {
      await worker.current?.kill();
      worker.current = null;
    }
  };
  try {
    const ends = await Promise.allSettled(Array.from({ length: Math.min(jobs, total) }, () => run().catch((error) => {
      queue.length = 0;
      throw error;
    })));
    const broken = ends.find((end) => end.status === "rejected");
    if (broken) throw broken.reason;
  } finally {
    await store.close();
  }
  return result;
}

async function main() {
  const { values } = parseArgs({
    options: { data: { type: "string" }, limit: { type: "string" }, only: { type: "string" }, jobs: { type: "string", default: String(JOBS) }, "retry-failed": { type: "boolean", default: false } },
  });
  const whole = (name) => {
    const n = Number(values[name]);
    if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} needs a whole number of 1 or more, not "${values[name]}"`);
    return n;
  };
  if (!values.data) throw new Error("--data <dir> is missing: the folder that holds sites.csv");
  const jobs = whole("jobs");
  let sites = checkSites(parseCsv(await readFile(join(values.data, "sites.csv"), "utf8")));
  if (values.only) {
    const wanted = values.only.split(",");
    const unknown = wanted.filter((domain) => !sites.some((site) => site.domain === domain));
    if (unknown.length) throw new Error(`not in sites.csv: ${unknown.join(", ")}`);
    sites = sites.filter((site) => wanted.includes(site.domain));
  }
  if (values.limit) sites = sites.slice(0, whole("limit"));
  const { captured, failed, skipped } = await captureAll(sites, values.data, { jobs, retryFailed: values["retry-failed"] });
  console.log(`captured ${captured}, failed ${failed}, skipped ${skipped}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`capture: ${error.message}`);
    process.exitCode = 1;
  });
}
