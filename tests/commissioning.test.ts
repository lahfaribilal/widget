import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  EMPTY_FILTERS, PAGE_SIZE, PROJECT_FIELDS, assessCommissioning, dayNumber, daysBetween, editDateDraft,
  buildPopulationFilter, loadPopulationPage, loadPopulationOptions, loadPopulationCounts, normalizeProjectPage, populationFilterKey, validateDates,
  type CommissioningDates, type CommissioningRow, type ProjectRecord, type PopulationCondition, type PopulationSource,
} from "../src/services/commissioning.ts";

const today = "2026-12-03";
const emptyDates: CommissioningDates = {
  comInTheory: null, comOutTheory: null, comInReal: null, comOutReal: null,
};

function dates(values: Partial<CommissioningDates>): CommissioningDates {
  return { ...emptyDates, ...values };
}

function row(key: string, values: Partial<CommissioningDates> = {}): CommissioningRow {
  return { key, vehicleKey: "shared-vehicle", vin: "SAMPLE-VIN", project: key, status: "Customer Usage", operational: null, dates: dates(values) };
}

test("calendar durations exclude an inclusive day and remain stable across DST", () => {
  assert.equal(daysBetween("2026-03-08", "2026-03-08"), 0);
  assert.equal(daysBetween("2026-03-08", "2026-03-09"), 1);
  assert.equal(daysBetween("2026-10-24", "2026-10-26"), 2);
  assert.equal(dayNumber("2026-02-30"), null);
  assert.equal(dayNumber("2026-01-01T00:00:00Z"), null);
});

test("completed commissioning is on time when its end meets the plan, even with a longer duration", () => {
  const result = assessCommissioning(dates({ comInTheory: "2026-11-10", comOutTheory: "2026-11-20", comInReal: "2026-11-01", comOutReal: "2026-11-20" }), today);
  assert.equal(result.tone, "green");
  assert.equal(result.label, "On time");
  assert.equal(result.realDuration, 19);
});

test("a late completion with equal or shorter duration uses yellow", () => {
  for (const realStart of ["2026-11-12", "2026-11-15"]) {
    const result = assessCommissioning(dates({ comInTheory: "2026-11-10", comOutTheory: "2026-11-20", comInReal: realStart, comOutReal: "2026-11-22" }), today);
    assert.equal(result.tone, "yellow");
    assert.equal(result.detail, "Duration respected");
  }
});

test("a late completion exceeding the planned duration uses dark orange", () => {
  const result = assessCommissioning(dates({ comInTheory: "2026-11-10", comOutTheory: "2026-11-20", comInReal: "2026-11-10", comOutReal: "2026-11-22" }), today);
  assert.equal(result.tone, "orange");
  assert.equal(result.detail, "Duration exceeded");
});

test("an ongoing commissioning remains within Theory end through that calendar date", () => {
  const result = assessCommissioning(dates({ comOutTheory: today, comInReal: "2026-12-01" }), today);
  assert.equal(result.label, "Within Theory end");
  assert.equal(result.detail, "As of today");
  assert.equal(result.realDuration, 2);
  assert.equal(result.theoryDuration, null);
});

test("ongoing late assessment uses elapsed duration without changing Real end", () => {
  const values = dates({ comInTheory: "2026-11-20", comOutTheory: "2026-11-30", comInReal: "2026-11-25" });
  const result = assessCommissioning(values, today);
  assert.equal(result.tone, "yellow");
  assert.equal(result.realDuration, 8);
  assert.equal(result.detail, "Duration respected · as of today");
  assert.equal(values.comOutReal, null);
  assert.equal(assessCommissioning({ ...values, comInReal: "2026-11-20" }, today).tone, "orange");
});

test("not-started commissioning shows planned or overdue start with no Real duration", () => {
  const overdue = assessCommissioning(dates({ comInTheory: "2026-12-01" }), today);
  assert.equal(overdue.label, "Start overdue");
  assert.equal(overdue.startDelay, 2);
  assert.equal(overdue.realDuration, null);
  assert.equal(assessCommissioning(dates({ comInTheory: "2026-12-05" }), today).label, "Planned");
  assert.equal(assessCommissioning(emptyDates, today).label, "Dates to complete");
});

test("completed commissioning with missing Theory end preserves the visible KPI fallback", () => {
  const result = assessCommissioning(dates({ comOutReal: "2026-12-01" }), today);
  assert.equal(result.tone, "green");
  assert.equal(result.label, "On time");
  assert.match(result.detail, /KPI fallback/);
  assert.ok(result.warnings.includes("Theory end missing"));
  assert.ok(result.warnings.includes("Real start missing"));
});

test("late commissioning with missing start dates flags unavailable duration", () => {
  const result = assessCommissioning(dates({ comOutTheory: "2026-11-30", comOutReal: "2026-12-01" }), today);
  assert.equal(result.label, "Late");
  assert.equal(result.tone, "neutral");
  assert.equal(result.detail, "Duration unavailable");
  assert.equal(result.realDuration, null);
});

test("validation flags inverted ranges, future Real dates, and invalid calendar dates beside their fields", () => {
  const errors = validateDates(dates({ comInTheory: "2026-12-04", comOutTheory: "2026-12-03", comInReal: "2026-12-05", comOutReal: "2026-12-04" }), today);
  assert.ok(errors.comInTheory);
  assert.ok(errors.comOutTheory);
  assert.match(errors.comInReal!, /future/);
  assert.match(errors.comOutReal!, /future/);
  assert.ok(validateDates(dates({ comInTheory: "2026-02-30" }), today).comInTheory);
  assert.deepEqual(validateDates(dates({ comInReal: today, comOutReal: today }), today), {});
  assert.throws(() => validateDates(emptyDates, "invalid"), /Today/);
});

interface MockOptions {
  $pageSize?: number;
  $nextPageToken?: string;
  $select?: unknown;
  $groupBy?: Record<string, unknown>;
  $orderBy?: Record<string, string>;
  $snapshot?: boolean;
}

interface QueryCall {
  kind: "page" | "aggregate";
  options: MockOptions;
  condition?: PopulationCondition;
}

function matches(record: ProjectRecord, condition?: PopulationCondition): boolean {
  if (!condition) return true;
  if ("$and" in condition) return condition.$and.every(item => matches(record, item));
  if ("$or" in condition) return condition.$or.some(item => matches(record, item));
  const [field, predicate] = Object.entries(condition)[0] as [keyof ProjectRecord, Record<string, string | boolean>];
  const value = record[field] ?? null;
  if ("$isNull" in predicate) return value === null;
  if ("$eq" in predicate) return value === predicate.$eq;
  return String(value ?? "").toLowerCase().startsWith(String(predicate.$startsWith).toLowerCase());
}

function mockSource(records: ProjectRecord[], calls: QueryCall[], condition?: PopulationCondition): PopulationSource {
  return {
    where(next: PopulationCondition) { return mockSource(records, calls, next); },
    async fetchPage(options: MockOptions) {
      calls.push({ kind: "page", options, condition });
      const matching = records.filter(record => matches(record, condition));
      const offset = Number(options.$nextPageToken ?? 0);
      const end = offset + options.$pageSize!;
      return { data: matching.slice(offset, end), nextPageToken: end < matching.length ? String(end) : undefined };
    },
    async aggregate(options: MockOptions) {
      calls.push({ kind: "aggregate", options, condition });
      const matching = records.filter(record => matches(record, condition));
      if (options.$groupBy) {
        const field = Object.keys(options.$groupBy)[0] as keyof ProjectRecord;
        const groups = new Map<string | null, number>();
        for (const record of matching) {
          const value = record[field] ?? null;
          groups.set(value, (groups.get(value) ?? 0) + 1);
        }
        return [...groups].map(([value, count]) => ({ $group: { [field]: value }, $count: count }));
      }
      return { $count: matching.length, pkLink: { exactDistinct: new Set(matching.map(record => record.pkLink).filter(value => value !== null && value !== undefined)).size } };
    },
  } as unknown as PopulationSource;
}

function population(): ProjectRecord[] {
  return Array.from({ length: 120 }, (_, index) => ({
    $primaryKey: `project-${index}`,
    pkLink: `vehicle-${Math.floor(index / 2)}`,
    vin: `VIN-${String(index).padStart(3, "0")}`,
    projectConecned: index < 50 ? "A" : "B",
    status: index % 2 ? "Customer Usage" : "Blocking Point",
    comOutReal: index % 3 === 0 ? "2026-12-01" : null,
  }));
}

const signal = () => new AbortController().signal;

test("first-page loading makes one bounded request and later pages require explicit requests", async () => {
  const calls: QueryCall[] = [];
  const source = mockSource(population(), calls);
  const first = await loadPopulationPage(source, EMPTY_FILTERS, undefined, signal());
  assert.equal(calls.length, 1);
  assert.equal(first.rows.length, PAGE_SIZE);
  assert.equal(first.nextPageToken, "50");
  assert.deepEqual(calls[0].options.$select, PROJECT_FIELDS);
  assert.deepEqual(calls[0].options.$orderBy, { vin: "asc", projectConecned: "asc", pk: "asc" });
  assert.equal(calls[0].options.$snapshot, true);
  const second = await loadPopulationPage(source, EMPTY_FILTERS, first.nextPageToken, signal());
  const last = await loadPopulationPage(source, EMPTY_FILTERS, second.nextPageToken, signal());
  assert.equal(second.rows[0].key, "project-50");
  assert.equal(last.rows.length, 20);
  assert.equal(last.nextPageToken, undefined);
  assert.equal(first.rows.length, 50);
  assert.equal(calls.length, 3);
});

test("server filters find associations beyond the first unfiltered page", async () => {
  const calls: QueryCall[] = [];
  const result = await loadPopulationPage(mockSource(population(), calls), {
    search: " vin-05 ", projects: ["B"], statuses: ["Customer Usage"], unfinishedOnly: true,
  }, undefined, signal());
  assert.deepEqual(result.rows.map(item => item.key), ["project-53", "project-55", "project-59"]);
  assert.ok(calls[0].condition);
});

test("filters preserve null and empty options and combine selections within each field", () => {
  const condition = buildPopulationFilter({ ...EMPTY_FILTERS, projects: ["", "A"], statuses: ["", "Customer Usage"] });
  assert.equal(matches({ $primaryKey: "nulls" }, condition), true);
  assert.equal(matches({ $primaryKey: "empty", projectConecned: "", status: "" }, condition), true);
  assert.equal(matches({ $primaryKey: "selected", projectConecned: "A", status: "Customer Usage" }, condition), true);
  assert.equal(matches({ $primaryKey: "other", projectConecned: "B", status: "Customer Usage" }, condition), false);
  assert.equal(buildPopulationFilter(EMPTY_FILTERS), undefined);
});

test("filter identity ignores search case, whitespace, and selection order", () => {
  const first = { ...EMPTY_FILTERS, search: " VIN-05 ", projects: ["B", "A"] };
  const second = { ...EMPTY_FILTERS, search: "vin-05", projects: ["A", "B"] };
  assert.equal(populationFilterKey(first), populationFilterKey(second));
  assert.notEqual(populationFilterKey(first), populationFilterKey({ ...second, unfinishedOnly: true }));
});

test("filter choices cover the full scope and totals use the active server filter without fetching records", async () => {
  const calls: QueryCall[] = [];
  const source = mockSource(population(), calls);
  const options = await loadPopulationOptions(source, signal());
  assert.deepEqual(options.projects, [{ value: "A", count: 50 }, { value: "B", count: 70 }]);
  assert.equal(options.statuses.length, 2);
  const totals = await loadPopulationCounts(source, { ...EMPTY_FILTERS, projects: ["B"] }, signal());
  assert.deepEqual(totals, { associations: 70, vehicles: 35 });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.kind === "aggregate"));
});

test("facet counts merge missing and empty values under Not specified", async () => {
  const source = mockSource([
    { $primaryKey: "missing" },
    { $primaryKey: "empty", projectConecned: "", status: "" },
    { $primaryKey: "named", projectConecned: "A", status: "Customer Usage" },
  ], []);
  const options = await loadPopulationOptions(source, signal());
  assert.deepEqual(options.projects, [{ value: "", count: 2 }, { value: "A", count: 1 }]);
  assert.deepEqual(options.statuses[0], { value: "", count: 2 });
});

test("an aggregation failure leaves the first page independently available", async () => {
  const source = {
    async fetchPage() { return { data: [{ $primaryKey: "available" }] }; },
    async aggregate() { throw new Error("Aggregation unavailable"); },
  } as unknown as PopulationSource;
  const [page, totals] = await Promise.allSettled([
    loadPopulationPage(source, EMPTY_FILTERS, undefined, signal()),
    loadPopulationCounts(source, EMPTY_FILTERS, signal()),
  ]);
  assert.equal(page.status, "fulfilled");
  if (page.status === "fulfilled") assert.equal(page.value.rows[0].key, "available");
  assert.equal(totals.status, "rejected");
});

test("an empty or short page retains its cursor for manual navigation", async () => {
  const source = { async fetchPage() { return { data: [], nextPageToken: "continue" }; } } as unknown as PopulationSource;
  const page = await loadPopulationPage(source, EMPTY_FILTERS, undefined, signal());
  assert.equal(page.rows.length, 0);
  assert.equal(page.nextPageToken, "continue");
});

test("query properties match the supplied schema and its unstarted association remains eligible", async () => {
  const schema = JSON.parse(readFileSync(new URL("../../docs/vehicle-management-by-project-table1/schema.json", import.meta.url), "utf8"));
  const available = new Set(schema.properties.map((property: { apiName: string }) => property.apiName));
  for (const field of [...PROJECT_FIELDS, "pk"]) assert.ok(available.has(field), `Unknown property ${field}`);
  const sample = JSON.parse(readFileSync(new URL("../../docs/vehicle-management-by-project-table1/sample.json", import.meta.url), "utf8"));
  const result = await loadPopulationPage(mockSource([{ ...sample, $primaryKey: sample.pk }], []), { ...EMPTY_FILTERS, unfinishedOnly: true }, undefined, signal());
  assert.equal(result.rows[0].vehicleKey, sample.pkLink);
  assert.equal(result.rows[0].project, sample.projectConecned);
  assert.equal(result.rows[0].status, "Customer Usage");
  assert.deepEqual(result.rows[0].dates, emptyDates);
});

test("page normalization preserves association keys and rejects missing identities", () => {
  const sameVehicle = { pkLink: "vehicle", vin: "SAME-VIN", projectConecned: "Project" };
  assert.equal(normalizeProjectPage({ data: [{ ...sameVehicle, $primaryKey: "first" }, { ...sameVehicle, $primaryKey: "second" }] }).rows.length, 2);
  assert.throws(() => normalizeProjectPage({ data: [{ $primaryKey: "" }] }), /primary key/);
});

test("repeated cursors are rejected and obsolete page or metadata responses are discarded", async () => {
  const repeating = { async fetchPage() { return { data: [], nextPageToken: "repeat" }; } } as unknown as PopulationSource;
  await assert.rejects(loadPopulationPage(repeating, EMPTY_FILTERS, "repeat", signal()), /repeated page token/);
  const pageController = new AbortController();
  const obsolete = {
    async fetchPage() { pageController.abort(); return { data: [{ $primaryKey: "obsolete" }] }; },
  } as unknown as PopulationSource;
  await assert.rejects(loadPopulationPage(obsolete, EMPTY_FILTERS, undefined, pageController.signal), { name: "AbortError" });
  const metadataController = new AbortController();
  const obsoleteMetadata = {
    async aggregate() { metadataController.abort(); return []; },
  } as unknown as PopulationSource;
  await assert.rejects(loadPopulationOptions(obsoleteMetadata, metadataController.signal), { name: "AbortError" });
});

test("date drafts remain independent across page changes and disappear on reversion", async () => {
  const source = mockSource(population(), []);
  const first = await loadPopulationPage(source, EMPTY_FILTERS, undefined, signal());
  const edited = first.rows[0];
  let drafts = editDateDraft(new Map(), edited, "comInReal", today);
  const second = await loadPopulationPage(source, EMPTY_FILTERS, first.nextPageToken, signal());
  assert.equal(second.rows.some(item => item.key === edited.key), false);
  assert.equal(drafts.get(edited.key)!.dates.comInReal, today);
  assert.equal(edited.dates.comInReal, null);
  drafts = editDateDraft(drafts, row("other-project"), "comInTheory", today);
  drafts = editDateDraft(drafts, edited, "comInReal", null);
  assert.equal(drafts.has(edited.key), false);
  assert.equal(drafts.has("other-project"), true);
});

test("unfinished filtering includes unstarted associations and retains an unsaved draft completion", async () => {
  const source = mockSource([
    { $primaryKey: "unstarted" },
    { $primaryKey: "completed", comInReal: "2026-12-01", comOutReal: "2026-12-02" },
    { $primaryKey: "ongoing", comInReal: "2026-12-01" },
  ], []);
  const filters = { ...EMPTY_FILTERS, unfinishedOnly: true };
  const first = await loadPopulationPage(source, filters, undefined, signal());
  const ongoing = first.rows.find(item => item.key === "ongoing")!;
  const drafts = editDateDraft(new Map(), ongoing, "comOutReal", today);
  const refreshed = await loadPopulationPage(source, filters, undefined, signal());
  assert.deepEqual(refreshed.rows.map(item => item.key), ["unstarted", "ongoing"]);
  assert.equal(drafts.get("ongoing")!.dates.comOutReal, today);
  assert.equal(drafts.get("ongoing")!.base.status, ongoing.status);
});
