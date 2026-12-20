import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import {
  EMPTY_FILTERS, PAGE_SIZE, PROJECT_FIELDS, assessCommissioning, dayNumber, daysBetween, editDateDraft,
  buildPopulationFilter, loadPopulationPage, loadPopulationOptions, loadPopulationCounts, normalizeProjectPage, populationFilterKey, validateDates,
  SHARED_FILTER_FIELDS, sharedFilterValues, sameSelection, syncSharedFilters,
  readSharedFilterState, filtersFromSharedState, patchSharedFilterState, additionalSharedChoiceState, EMPTY_STRING_CHOICE, loadSharedUsageOptions, type UsageSource,
  type SharedFilters,
  loadVehiclesForPage, searchVehicleKeys, VEHICLE_FIELDS, IDENTIFIER_LABELS, vehicleIdentifierText,
  type VehicleRecord, type VehicleSource,
  CHARACTERISTIC_FIELDS, buildCharacteristicFilter, loadCharacteristicOptions,
  CHOICE_PAGE_SIZE, CHOICE_CONCURRENCY, CHOICE_CACHE_TTL_MS, createCharacteristicOptionsLoader,
  buildSaveOperations, changedProjectFields, editCommentDraft, editStatusDraft,
  STATUS_ORDER, normalizeStatus, compareStatuses, expandStatusValues,
  consolidateStatusHistory, loadStatusHistory, type StatusHistoryRecord, type StatusHistorySource,
  layoutStatusSegments, statusBoundaryDate,
  previewProjection, validateProjection, applyProjectionDrafts, projectionFieldsFromHistory, loadProjectionKey, undoProjectionRemoval,
  type ProjectionSource, type ProjectionDraft,
  loadVehicleComment, projectValues, saveCommissioningChanges, validateProjectDraft,
  type CommissioningDates, type CommissioningRow, type ProjectRecord, type PopulationCondition, type PopulationSource,
} from "../src/services/commissioning.ts";

const today = "2026-12-03";

test("staged removal restores recorded history and Undo preserves earlier edits", () => {
  const projected: StatusHistoryRecord = { $primaryKey: "gantt", status: "Workshop Activities",
    hitorizationSource: "Timeline_view Projection", startDateProjection: "2027-02-15", endDateProjection: "2027-02-16" };
  const recorded: StatusHistoryRecord = { status: "Customer Usage", hitorizationSource: "TimeLine_View", statusStartTime: "2027-02-14T00:00:00Z" };
  const base = projectionFieldsFromHistory(projected)!;
  const removal: ProjectionDraft = { ...base, id: 1, row: row("association"), projectionKey: "projection",
    historyKey: "gantt", base, removed: true };
  const history = [recorded, projected];
  assert.deepEqual(applyProjectionDrafts(history, [removal]), [recorded]);
  const segments = consolidateStatusHistory(applyProjectionDrafts(history, [removal]),
    dates({ comInReal: "2027-02-14" }), "2027-02-17");
  assert.equal(segments.length, 1);
  assert.equal(segments[0]?.status, "Customer Usage");
  assert.equal(undoProjectionRemoval(removal), undefined);
  const restored = undoProjectionRemoval({ ...removal, status: "Blocking Point" });
  assert.equal(restored?.removed, false);
  assert.equal(restored?.status, "Blocking Point");
  assert.deepEqual(applyProjectionDrafts(history, []), history);
});

test("deletions save before reused ranges, omit unsaved removals, and retain failed operations", async () => {
  const base = { status: "Workshop Activities", operational: "", startDate: "2027-02-15", endDate: "2027-02-16" };
  const operations = buildSaveOperations(new Map(), new Map(), [
    { ...base, id: 1, row: row("association") },
    { ...base, id: 2, row: row("association"), projectionKey: "selected-projection", historyKey: "gantt", removed: true },
    { ...base, id: 3, row: row("association"), removed: true },
  ]);
  assert.equal(operations.length, 2);
  assert.equal(operations[0]?.kind, "projectionDelete");
  assert.deepEqual(operations[0]?.parameters, { project: "association", projection: "selected-projection" });
  assert.equal(operations[1]?.kind, "projection");
  const result = await saveCommissioningChanges(operations, async operation => {
    if (operation.kind === "projectionDelete") throw new Error("Permission denied");
  });
  assert.equal(result.failed[0]?.operation, operations[0]);
  assert.equal(result.succeeded[0], operations[1]);
});

test("editing a projection replaces its full range and validates against other projections", () => {
  const original: StatusHistoryRecord = { $primaryKey: "gantt-1", status: "Commissioning Phase 3",
    hitorizationSource: "Timeline_view Projection", startDateProjection: "2027-02-15", endDateProjection: "2027-02-16" };
  const other = { ...original, $primaryKey: "gantt-2", startDateProjection: "2027-02-20", endDateProjection: "2027-02-21" };
  const recorded = { $primaryKey: "recorded", status: "Customer Usage", hitorizationSource: "TimeLine_View" };
  const base = projectionFieldsFromHistory(original)!;
  assert.equal(base.endDate, "2027-02-16");
  const edit: ProjectionDraft = { ...base, id: 1, row: row("association"), projectionKey: "projection-1",
    historyKey: "gantt-1", base, status: "Functional Partial", operational: "50%", startDate: "2027-02-17", endDate: "2027-02-18" };
  const history = [recorded, original, other];
  const preview = applyProjectionDrafts(history, [edit]);
  assert.equal(preview.length, 3);
  assert.ok(preview.includes(recorded));
  assert.ok(!preview.includes(original));
  assert.equal(preview.find(record => record.$primaryKey === "gantt-1")?.draftId, 1);
  const validationHistory = preview.filter(record => record.draftId !== edit.id);
  assert.equal(validateProjection(edit, validationHistory), undefined);
  assert.match(validateProjection({ ...edit, endDate: "2027-02-20" }, validationHistory)?.message ?? "", /Overlaps/);
  assert.deepEqual(applyProjectionDrafts(history, []), history);
  assert.equal(original.status, "Commissioning Phase 3");
});

test("projection lookup uses the association and history link and rejects ambiguous matches", async () => {
  let matches = [{ $primaryKey: "different-projection-key" }];
  const source = { where(query: unknown) {
    assert.deepEqual(query, { $and: [{ projectPk: { $eq: "association" } }, { historyRecordId: { $eq: "gantt-key" } }] });
    return { async fetchPage() { return { data: matches }; } };
  } } as unknown as ProjectionSource;
  const signal = new AbortController().signal;
  assert.equal(await loadProjectionKey(source, "association", "gantt-key", signal), "different-projection-key");
  matches = [];
  await assert.rejects(loadProjectionKey(source, "association", "gantt-key", signal), /unique projection/);
  matches = [{ $primaryKey: "one" }, { $primaryKey: "two" }];
  await assert.rejects(loadProjectionKey(source, "association", "gantt-key", signal), /unique projection/);
});

test("mixed projection saves select edit and create separately and retain failed edits", async () => {
  const fields = { status: "Functional Partial", operational: "50%", startDate: "2027-02-15", endDate: "2027-02-16" };
  const operations = buildSaveOperations(new Map(), new Map(), [
    { ...fields, id: 1, row: row("association"), projectionKey: "projection-key", historyKey: "gantt-key" },
    { ...fields, id: 2, row: row("association") },
  ]);
  const edit = operations[0];
  assert.ok(edit?.kind === "projectionEdit");
  assert.equal(edit.parameters.projection, "projection-key");
  assert.equal(edit.parameters.project, "association");
  assert.equal(operations[1]?.kind, "projection");
  const result = await saveCommissioningChanges(operations, async operation => {
    if (operation.kind === "projectionEdit") throw new Error("Permission denied");
  });
  assert.equal(result.failed[0]?.operation, edit);
  assert.equal(result.succeeded[0], operations[1]);
});
const emptyDates: CommissioningDates = {
  comInTheory: null, comOutTheory: null, comInReal: null, comOutReal: null,
};

function dates(values: Partial<CommissioningDates>): CommissioningDates {
  return { ...emptyDates, ...values };
}

function row(key: string, values: Partial<CommissioningDates> = {}): CommissioningRow {
  return { key, vehicleKey: "shared-vehicle", vin: "SAMPLE-VIN", vehicleId: "", contremarque: "", title_: "", vehicleFound: false, project: key, status: "Customer Usage", operational: null, dates: dates(values) };
}

test("status projections override recorded dates, including both endpoints, and extend the timeline", () => {
  const recorded: StatusHistoryRecord = {
    status: "Commissioning Phase 2", hitorizationSource: "TimeLine_View", statusStartTime: "2026-12-01T12:00:00",
  };
  const projections: StatusHistoryRecord[] = [
    { status: "Workshop Activities", hitorizationSource: "Timeline_view Projection", startDateProjection: "2026-12-05", endDateProjection: "2026-12-06" },
    { status: "Commissioning Phase 5", hitorizationSource: "Timeline_view Projection", startDateProjection: "2026-12-15", endDateProjection: "2026-12-15" },
  ];
  const history = [recorded, ...projections, { ...recorded, status: "Blocking Point", hitorizationSource: "Status_Update" }];
  const ranges = (values: Partial<CommissioningDates>) => consolidateStatusHistory(history, dates(values), "2026-12-10")
    .map(({ start, end, status, projected }) => [start - dayNumber("2026-12-01")! + 1, end - dayNumber("2026-12-01")!, status, projected]);
  assert.deepEqual(ranges({ comInReal: "2026-12-03" }), [
    [3, 4, "Commissioning Phase 2", false], [5, 6, "Workshop Activities", true],
    [7, 10, "Commissioning Phase 2", false], [15, 15, "Commissioning Phase 5", true],
  ]);
  assert.deepEqual(ranges({ comInReal: "2026-12-03", comOutReal: "2026-12-05" }), [
    [3, 4, "Commissioning Phase 2", false], [5, 6, "Workshop Activities", true],
    [15, 15, "Commissioning Phase 5", true],
  ]);
  assert.deepEqual(ranges({}), [[5, 6, "Workshop Activities", true], [15, 15, "Commissioning Phase 5", true]]);
});

test("status history retains sub-day changes and can display legacy projection timestamps", () => {
  const start = dayNumber("2026-12-03")!;
  const history = [
    { status: "General Assembly", hitorizationSource: "TimeLine_View", statusStartTime: "2026-12-03T00:00:00", statusEndTime: "2026-12-03T12:00:00" },
    { status: "Blocking point", hitorizationSource: "TimeLine_View", statusStartTime: "2026-12-03T12:00:00" },
    { status: "Customer Usage", hitorizationSource: "Timeline_view Projection", statusStartTime: "2026-12-05T17:00:00", statusEndTime: "2026-12-06T17:00:00" },
  ];
  assert.deepEqual(consolidateStatusHistory(history, dates({ comInReal: "2026-12-03", comOutReal: "2026-12-03" }), "2026-12-04"), [
    { start, end: start + 0.5, status: "General Assembly", projected: false },
    { start: start + 0.5, end: start + 1, status: "Blocking Point", projected: false },
    { start: start + 2, end: start + 4, status: "Customer Usage", projected: true },
  ]);
});

test("loads only one association's timeline sources and follows history page tokens", async () => {
  const queries: unknown[] = [];
  const tokens: unknown[] = [];
  const recorded = { status: "Commissioning Phase 2", hitorizationSource: "TimeLine_View" };
  const projected = { status: "Commissioning Phase 3", hitorizationSource: "Timeline_view Projection" };
  const source = {
    where(query: unknown) {
      queries.push(query);
      return {
        async fetchPage({ $nextPageToken, $snapshot }: { $nextPageToken?: string; $snapshot: boolean }) {
          assert.equal($snapshot, true);
          tokens.push($nextPageToken);
          return $nextPageToken ? { data: [projected] } : { data: [recorded], nextPageToken: "next" };
        },
      };
    },
  } as unknown as StatusHistorySource;
  assert.deepEqual(await loadStatusHistory(source, "585822602156", new AbortController().signal), [recorded, projected]);
  assert.deepEqual(queries, [{
    $and: [
      { projectPk: { $eq: "585822602156" } },
      { $or: [
        { hitorizationSource: { $eq: "TimeLine_View" } },
        { hitorizationSource: { $eq: "Timeline_view Projection" } },
      ] },
    ],
  }]);
  assert.deepEqual(tokens, [undefined, "next"]);
});

test("timeline groups unreadably short periods while leaving readable bars at their real width", () => {
  const segments = [
    { start: 0, end: 0.1, status: "General Assembly", projected: false },
    { start: 0.1, end: 0.2, status: "Functional Partial", projected: false },
    { start: 15, end: 17, status: "Flying Test", projected: false },
    { start: 99.8, end: 100, status: "Blocking Point", projected: true },
  ];
  const wide = layoutStatusSegments(segments, 0, 100, 1000);
  assert.deepEqual(wide, {
    bars: [segments[2]],
    markers: [{ left: 20, segments: segments.slice(0, 2) }, { left: 980, segments: [segments[3]] }],
  });
  assert.deepEqual(layoutStatusSegments(segments, 0, 100, 300).bars, []);
  assert.deepEqual(layoutStatusSegments(segments, 0, 100, 0), { bars: segments, markers: [] });
  assert.deepEqual(layoutStatusSegments(segments, 0, 100, 10_000), { bars: segments, markers: [] });
});

test("timeline marker details recover the local time of a short recorded status", () => {
  const time = "2026-12-03T09:07:23.457";
  const [segment] = consolidateStatusHistory([
    { status: "General Assembly", hitorizationSource: "TimeLine_View", statusStartTime: time },
  ], dates({ comInReal: "2026-12-03" }), "2026-12-03");
  assert.equal(statusBoundaryDate(segment!.start).getTime(), new Date(time).getTime());
});

test("projection drafts reject inclusive saved and draft overlaps but may overlay recorded status", () => {
  const fields = { status: "Functional Partial", startDate: "2026-12-12", endDate: "2026-12-12", operational: "25%" };
  const recorded = {
    hitorizationSource: "TimeLine_View", status: "Commissioning Phase 2",
    statusStartTime: "2026-12-11T00:00:00", statusEndTime: "2026-12-13T00:00:00",
  };
  const saved = {
    hitorizationSource: "Timeline_view Projection", status: "Commissioning Phase 3",
    startDateProjection: "2026-12-08", endDateProjection: "2026-12-11",
  };
  assert.equal(validateProjection(fields, [recorded, saved]), undefined);
  assert.match(validateProjection({ ...fields, startDate: "2026-12-11" }, [saved])?.message ?? "", /Overlaps/);
  assert.match(validateProjection(fields, [previewProjection(fields)])?.message ?? "", /Overlaps/);
  assert.equal(validateProjection({ ...fields, operational: "100%" }, [])?.field, "operational");
  assert.equal(validateProjection({ ...fields, endDate: "2026-12-10" }, [])?.field, "endDate");

  const segments = consolidateStatusHistory([recorded, previewProjection(fields)],
    dates({ comInReal: "2026-12-11" }), "2026-12-14");
  assert.equal(segments.length, 2);
  assert.equal(segments[0]?.end, dayNumber(fields.startDate));
  assert.deepEqual(segments[1], {
    start: dayNumber(fields.startDate), end: dayNumber("2026-12-13"),
    status: fields.status, projected: true, draft: true, operational: "25%",
  });
});

test("mixed save batches call projection creates after current status edits and track each failed draft separately", async () => {
  const association = row("J4U");
  const projects = editStatusDraft(new Map(), association, { status: "Flying Test" });
  const operations = buildSaveOperations(projects, new Map(), [
    { id: 1, row: association, status: "Functional Partial", startDate: "2026-12-12", endDate: "2026-12-12", operational: "75%" },
    { id: 2, row: association, status: "Commissioning Phase 3", startDate: "2027-01-01", endDate: "2027-01-02", operational: "25%" },
  ]);
  const calls: string[] = [];
  const result = await saveCommissioningChanges(operations, async operation => {
    calls.push(operation.kind);
    if (operation.kind !== "projection") return;
    assert.equal(operation.parameters.project, association.key);
    assert.equal(operation.parameters.currentUser, "");
    assert.equal(operation.parameters.operational, operation.id === 1 ? "75%" : "");
    if (operation.id === 2) throw new Error("Overlap with saved projection");
  });
  assert.deepEqual(calls, ["project", "projection", "projection"]);
  assert.equal(result.succeeded[1]?.kind, "projection");
  const failure = result.failed[0]?.operation;
  assert.ok(failure?.kind === "projection");
  assert.equal(failure.id, 2);
});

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
    where(next: PopulationCondition) { return mockSource(records, calls, condition ? { $and: [condition, next] } : next); },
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

test("shared project and status selections match the same association, and clearing broadens the scope", async () => {
  const source = mockSource([
    { $primaryKey: "v1-A", pkLink: "v1", projectConecned: "A", status: "Flying Test" },
    { $primaryKey: "v1-B", pkLink: "v1", projectConecned: "B", status: "Customer Usage" },
    { $primaryKey: "v2-A", pkLink: "v2", projectConecned: "A", status: "Customer Usage" },
    { $primaryKey: "outside-A", pkLink: "outside", projectConecned: "A", status: "Customer Usage" },
  ], []);
  const incoming = { projects: ["A"], statuses: ["Customer Usage"] };
  const filters = syncSharedFilters(EMPTY_FILTERS, {}, incoming);
  assert.deepEqual((await loadPopulationPage(source, filters, undefined, signal())).rows.map(item => item.key), ["v2-A", "outside-A"]);
  assert.deepEqual(await loadPopulationCounts(source, filters, signal()), { associations: 2, vehicles: 2 });
  const options = await loadPopulationOptions(source, signal(), filters.projects);
  assert.deepEqual(options.projects, [{ value: "A", count: 3 }, { value: "B", count: 1 }]);
  const broadened = syncSharedFilters(filters, incoming, { projects: [], statuses: [] });
  assert.equal((await loadPopulationPage(source, broadened, undefined, signal())).rows.length, 4);
});

test("all shared selections hydrate controls without replacing local search or unfinished state", () => {
  const incoming: SharedFilters = Object.fromEntries(SHARED_FILTER_FIELDS.map(field => [field, [`${field}-selected`]]));
  const initial = { ...EMPTY_FILTERS, search: "local search", unfinishedOnly: true };
  const filters = syncSharedFilters(initial, {}, incoming);
  for (const field of SHARED_FILTER_FIELDS) assert.deepEqual(sharedFilterValues(filters, field), incoming[field]);
  assert.equal(filters.search, "local search");
  assert.equal(filters.unfinishedOnly, true);
  assert.deepEqual(initial.characteristics, {});
  assert.equal(syncSharedFilters(filters, incoming, incoming), filters);
});

test("shared host echoes preserve concurrent local edits and unbound selections", () => {
  const incoming = { step: ["X0"], energy: ["BEV"] };
  let filters = syncSharedFilters(EMPTY_FILTERS, {}, incoming);
  filters = { ...filters, characteristics: { ...filters.characteristics, step: ["X2"], energy: ["MHEV"], program: ["Local"] } };
  const echo = { step: ["X2"], energy: ["BEV"] };
  const merged = syncSharedFilters(filters, incoming, echo);
  assert.deepEqual(merged.characteristics, { step: ["X2"], energy: ["MHEV"], program: ["Local"] });
  const cleared = syncSharedFilters(merged, echo, { energy: ["BEV"] });
  assert.deepEqual(cleared.characteristics?.step, []);
  assert.deepEqual(cleared.characteristics?.energy, ["MHEV"]);
  assert.equal(sameSelection(["A", "B"], ["B", "A", "A"]), true);
});

test("missing selections survive named-value host updates for every shared field", () => {
  for (const field of SHARED_FILTER_FIELDS) {
    const local = syncSharedFilters(EMPTY_FILTERS, {}, { [field]: ["", "A"] });
    const echoed = syncSharedFilters(local, {}, { [field]: ["A"] });
    assert.equal(echoed, local);
    const replaced = syncSharedFilters(echoed, { [field]: ["A"] }, { [field]: ["B"] });
    assert.deepEqual(sharedFilterValues(replaced, field), ["B", ""]);
    const cleared = syncSharedFilters(replaced, { [field]: ["B"] }, {});
    assert.deepEqual(sharedFilterValues(cleared, field), [""]);
    // A local reset or uncheck removes the missing selection, even on later host changes.
    const reset = syncSharedFilters(EMPTY_FILTERS, {}, { [field]: ["C"] });
    assert.deepEqual(sharedFilterValues(reset, field), ["C"]);
  }
});

test("local missing drivetrain remains ORed with named values in rows and counts after host echoes", async () => {
  const projects = mockSource(["null", "empty", "automatic", "manual"].map(key => ({ $primaryKey: key, pkLink: key })), []);
  const vehicles = searchableVehicles([
    { title: "null", drivetrain: null }, { title: "empty", drivetrain: "" },
    { title: "automatic", drivetrain: "Automatic" }, { title: "manual", drivetrain: "Manual" },
  ], []);
  const local = { ...EMPTY_FILTERS, characteristics: { drivetrain: ["", "Automatic"] } };
  const filters = syncSharedFilters(local, {}, { drivetrain: ["Automatic"] });
  assert.deepEqual((await loadPopulationPage(projects, filters, undefined, signal(), vehicles)).rows.map(item => item.key).sort(), ["automatic", "empty", "null"]);
  assert.deepEqual(await loadPopulationCounts(projects, filters, signal(), vehicles), { associations: 3, vehicles: 3 });
  const missingOnly = syncSharedFilters(filters, { drivetrain: ["Automatic"] }, {});
  assert.deepEqual(await loadPopulationCounts(projects, missingOnly, signal(), vehicles), { associations: 2, vehicles: 2 });
  assert.deepEqual(await loadPopulationCounts(projects, EMPTY_FILTERS, signal(), vehicles), { associations: 4, vehicles: 4 });
});

test("saved-view preferences hydrate without echoing and identifier changes emit independently", () => {
  const source = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const normalizeSource = source.slice(source.indexOf("function normalizeVehicleIdentifier("), source.indexOf("export function CommissioningWidget("));
  const normalize = new Function("IDENTIFIER_LABELS", stripTypeScriptTypes(normalizeSource) + "return normalizeVehicleIdentifier;")(IDENTIFIER_LABELS);
  for (const value of Object.keys(IDENTIFIER_LABELS)) assert.equal(normalize(value), value);
  for (const value of [undefined, "", "invalid", "toString"]) assert.equal(normalize(value), "title_");
  const preferences = source.slice(source.indexOf("  const [identifier, commitIdentifier]"), source.indexOf("  const [expanded, setExpanded]"));
  const effects: Array<() => void> = [];
  const changes: string[] = [];
  let selected = "";
  let filters = { ...EMPTY_FILTERS, search: "keep search", projects: ["keep project"], unfinishedOnly: false };
  const setIdentifier = new Function("useState", "useEffect", "normalizeVehicleIdentifier", "vehicleIdentifierReference", "unfinishedOnlyReference", "commitFilters", "onVehicleIdentifierChange",
    stripTypeScriptTypes(preferences) + "return setIdentifier;")(
      (initialize: () => string) => { selected = initialize(); return [selected, (value: string) => { selected = value; }]; },
      (effect: () => void) => effects.push(effect), normalize, "vin", true,
      (update: (value: typeof filters) => typeof filters) => { filters = update(filters); },
      (value: string) => changes.push(value));
  assert.equal(selected, "vin");
  effects.forEach(effect => effect());
  assert.equal(filters.unfinishedOnly, true);
  assert.equal(filters.search, "keep search");
  assert.deepEqual(filters.projects, ["keep project"]);
  assert.deepEqual(changes, []);
  setIdentifier("vin");
  assert.deepEqual(changes, []);
  setIdentifier("contremarque");
  assert.equal(selected, "contremarque");
  assert.deepEqual(changes, ["contremarque"]);
});

test("view preference events update their declared String and Boolean parameters", () => {
  const source = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
  const configSource = readFileSync(new URL("../src/main.config.ts", import.meta.url), "utf8")
    .replace(/^import .*;\r?$/gm, "").replace("export default defineConfig(", "return defineConfig(");
  const config = new Function("defineConfig", "VehicleManagementByProjectTable1", "VmVehicleManagementMain", configSource)((value: unknown) => value, {}, {});
  for (const [prop, parameter, value, type] of [
    ["onVehicleIdentifierChange", "vehicleIdentifier", "vin", "string"],
    ["onUnfinishedOnlyChange", "unfinishedOnly", false, "boolean"],
  ] as const) {
    const callback = source.match(new RegExp(prop + "=\\{value => (.*)\\}"))![1];
    const calls: Array<{ event: string; payload: { parameterUpdates: Record<string, unknown> } }> = [];
    new Function("emitEvent", "value", callback)((event: string, payload: { parameterUpdates: Record<string, unknown> }) => calls.push({ event, payload }), value);
    assert.deepEqual(config.events[calls[0].event].parameterUpdateIds, [parameter]);
    assert.equal(config.parameters[parameter].type, type);
    assert.deepEqual(calls[0].payload.parameterUpdates, { [parameter]: value });
  }
});

test("shared selections preserve server pagination and local reset clears every shared field", async () => {
  const source = mockSource(population(), []);
  const filters = syncSharedFilters(EMPTY_FILTERS, {}, { projects: ["B"], statuses: ["Customer Usage", "Blocking Point"] });
  const first = await loadPopulationPage(source, filters, undefined, signal());
  const second = await loadPopulationPage(source, filters, first.nextPageToken, signal());
  assert.equal(first.rows.length, PAGE_SIZE);
  assert.equal(second.rows.length, 20);
  assert.equal(second.nextPageToken, undefined);
  assert.deepEqual(await loadPopulationCounts(source, filters, signal()), { associations: 70, vehicles: 35 });
  for (const field of SHARED_FILTER_FIELDS) assert.deepEqual(sharedFilterValues(EMPTY_FILTERS, field), []);
  assert.equal((await loadPopulationCounts(source, EMPTY_FILTERS, signal())).associations, 120);
});

test("status and date drafts combine, preserve independent edits, and disappear only after full reversion", () => {
  const base = row("p");
  let drafts = editDateDraft(new Map(), base, "comInTheory", "2026-12-10");
  drafts = editStatusDraft(drafts, base, { status: "Functional Partial" });
  assert.equal(projectValues(drafts.get("p")!).dates.comInTheory, "2026-12-10");
  assert.equal(validateProjectDraft(drafts.get("p")!, today).operational, "Select 25%, 50%, or 75%.");
  drafts = editStatusDraft(drafts, base, { operational: "100%" });
  assert.equal(validateProjectDraft(drafts.get("p")!, today).operational, "Select 25%, 50%, or 75%.");
  drafts = editStatusDraft(drafts, base, { operational: "75%" });
  assert.deepEqual(validateProjectDraft(drafts.get("p")!, today), {});
  drafts = editDateDraft(drafts, base, "comInTheory", null);
  assert.deepEqual(changedProjectFields(drafts.get("p")!), ["status", "_Operationnal"]);
  drafts = editStatusDraft(drafts, base, { status: base.status });
  assert.equal(drafts.size, 0);
  assert.deepEqual(base.dates, emptyDates);
});

test("switching away from Functional Partial explicitly clears percentage without filling dates", () => {
  const base = { ...row("p"), status: "Functional Partial", operational: "75%" };
  const drafts = editStatusDraft(new Map(), base, { status: "Blocking Point" });
  const operations = buildSaveOperations(drafts, new Map());
  assert.deepEqual(operations[0].parameters, { project: "p", changedFields: ["status", "_Operationnal"], status: "Blocking Point" });
  assert.deepEqual(projectValues(drafts.get("p")!).dates, emptyDates);
  assert.deepEqual(validateProjectDraft({ base, dates: base.dates }, today), {});
});

test("date-only editing preserves a legacy percentage, and project edits validate effective date ranges", () => {
  const base = { ...row("p"), status: "Functional Partial", operational: "0%" };
  const drafts = editDateDraft(new Map(), base, "comInTheory", "2026-12-05");
  assert.deepEqual(validateProjectDraft(drafts.get("p")!, today), {});
  assert.deepEqual(buildSaveOperations(drafts, new Map())[0].parameters,
    { project: "p", changedFields: ["comInTheory"], comInTheory: "2026-12-05" });
  const invalid = { ...row("invalid", { comInReal: "2026-12-02", comOutReal: "2026-12-01" }) };
  const statusDrafts = editStatusDraft(new Map(), invalid, { status: "Blocking Point" });
  assert.ok(validateProjectDraft(statusDrafts.get("invalid")!, today).comOutReal);
});

test("shared comments retain full text across projects and revert against their original baseline", () => {
  const a = row("a"), b = row("b");
  const fullText = "Existing comment\nSecond line\n" + "x".repeat(5000);
  let drafts = editCommentDraft(new Map(), a, fullText, `${fullText}\nMore`);
  drafts = editCommentDraft(drafts, b, "different live value", `${fullText}\nMore again`);
  assert.equal(drafts.size, 1);
  assert.equal(drafts.get(a.vehicleKey)!.base, fullText);
  assert.equal(drafts.get(a.vehicleKey)!.row.key, "b");
  drafts = editCommentDraft(drafts, a, "different live value", fullText);
  assert.equal(drafts.size, 0);
  let originallyEmpty = editCommentDraft(new Map(), a, null, "new");
  originallyEmpty = editCommentDraft(originallyEmpty, b, "concurrent live value", "");
  assert.equal(originallyEmpty.size, 0);
});

test("save plan includes hidden projects and one independent comment per vehicle, with masked clears", () => {
  const a = row("a", { comOutTheory: "2026-12-20" }), b = row("b");
  let projects = editDateDraft(new Map(), a, "comOutTheory", null);
  projects = editStatusDraft(projects, b, { status: "Blocking Point" });
  const comments = editCommentDraft(new Map(), b, "Existing full comment", "");
  const operations = buildSaveOperations(projects, comments);
  assert.equal(operations.length, 3);
  assert.deepEqual(operations.map(op => op.parameters), [
    { project: "a", changedFields: ["comOutTheory"] },
    { project: "b", changedFields: ["status"], status: "Blocking Point" },
    { project: "b", changedFields: ["historic"] },
  ]);
  assert.equal(operations.filter(op => op.kind === "comment").length, 1);
  assert.ok(operations.every(op => !("currentUser" in op.parameters)));
});

test("comment-only updates do not carry invalid dates, a status or a percentage", () => {
  const base = { ...row("p", { comInReal: "2099-01-01", comOutReal: "2020-01-01" }), status: "Functional Partial", operational: "0%" };
  const comments = editCommentDraft(new Map(), base, "old", "new");
  assert.deepEqual(buildSaveOperations(new Map(), comments)[0].parameters,
    { project: "p", changedFields: ["historic"], historic: "new" });
});

test("save executor serializes shared-vehicle updates, reports partial failures and never retries", async () => {
  const a = row("a"), b = row("b");
  let projects = editStatusDraft(new Map(), a, { status: "Blocking Point" });
  projects = editStatusDraft(projects, b, { status: "Customer Delivery" });
  const operations = buildSaveOperations(projects, editCommentDraft(new Map(), a, "old", "new"));
  const called: string[] = [], progress: number[] = [];
  let inFlight = 0;
  const result = await saveCommissioningChanges(operations, async operation => {
    assert.notEqual(operation.kind, "projection");
    if (operation.kind === "projection") throw new Error("Unexpected projection");
    const { parameters } = operation;
    assert.equal(inFlight++, 0);
    called.push(`${parameters.project}:${parameters.changedFields[0]}`);
    await Promise.resolve();
    inFlight--;
    if (parameters.project === "b") throw new Error("Permission denied");
  }, count => progress.push(count));
  assert.deepEqual(called, ["a:status", "b:status", "a:historic"]);
  assert.deepEqual(progress, [1, 2, 3]);
  assert.equal(result.succeeded.length, 2);
  assert.equal(result.failed[0].operation.row.key, "b");
  assert.equal(result.failed[0].message, "Permission denied");
  assert.equal(projects.size, 2); // Executor leaves UI draft reconciliation to confirmed outcomes.
});

test("canonical statuses merge casing and shipment aliases in the client's exact order", () => {
  assert.deepEqual(STATUS_ORDER, ["Customer Usage", "Functional Partial", "Blocking Point", "Workshop Activities", "In transit / Shipment",
    "Flying Test", "Update xCU", "Commissioning Phase 1", "Commissioning Phase 2", "Commissioning Phase 3",
    "Commissioning Phase 4", "Commissioning Phase 5", "General Assembly", "Scrapped"]);
  assert.equal(normalizeStatus(" blocking point "), "Blocking Point");
  assert.equal(normalizeStatus("COMMISSIONING   PHASE 2"), "Commissioning Phase 2");
  assert.equal(normalizeStatus("Shipment"), "In transit / Shipment");
  assert.equal(normalizeStatus("In Transit/Shipment"), "In transit / Shipment");
  assert.equal(normalizeStatus("Update XCU"), "Update xCU");
  assert.equal(normalizeStatus("Unrecognized"), "Unrecognized");
  assert.deepEqual([...STATUS_ORDER].reverse().sort(compareStatuses), STATUS_ORDER);
  const hydrated = syncSharedFilters(EMPTY_FILTERS, {}, { statuses: ["Blocking point", "Blocking Point", "shipment"] });
  assert.deepEqual(hydrated.statuses, ["Blocking Point", "In transit / Shipment"]);
  assert.deepEqual(expandStatusValues(["Blocking Point"], ["Blocking point", "BLOCKING POINT", "Flying Test"]),
    ["Blocking Point", "Blocking point", "BLOCKING POINT"]);
});

test("canonical status filters retain all actual variants, merged counts and project scope", async () => {
  const source = mockSource([
    { $primaryKey: "a", pkLink: "v1", projectConecned: "A", status: "Blocking point" },
    { $primaryKey: "b", pkLink: "v2", projectConecned: "A", status: "Blocking Point" },
    { $primaryKey: "c", pkLink: "v3", projectConecned: "A", status: "BLOCKING POINT" },
    { $primaryKey: "d", pkLink: "v4", projectConecned: "B", status: "Blocking point" },
    { $primaryKey: "e", pkLink: "v5", projectConecned: "A", status: "Shipment" },
    { $primaryKey: "f", pkLink: "v6", projectConecned: "A", status: "In transit/Shipment" },
    { $primaryKey: "g", pkLink: "v7", projectConecned: "A", status: "Customer Usage" },
  ], []);
  const options = await loadPopulationOptions(source, signal(), ["A"]);
  assert.deepEqual(options.statuses, [
    { value: "Customer Usage", count: 1 }, { value: "Blocking Point", count: 3 }, { value: "In transit / Shipment", count: 2 },
  ]);
  const filters = { ...EMPTY_FILTERS, projects: ["A"], statuses: ["Blocking Point"] };
  assert.deepEqual((await loadPopulationPage(source, filters, undefined, signal())).rows.map(value => value.key), ["a", "b", "c"]);
  assert.deepEqual(await loadPopulationCounts(source, filters, signal()), { associations: 3, vehicles: 3 });
  assert.equal((await loadPopulationCounts(source, { ...filters, statuses: ["In transit / Shipment"] }, signal())).associations, 2);
  assert.equal((await loadPopulationCounts(source, { ...filters, statuses: [] }, signal())).associations, 6);
  const unchanged = row("legacy"); unchanged.status = "Blocking point";
  assert.equal(normalizeStatus(unchanged.status), "Blocking Point");
  assert.deepEqual(changedProjectFields({ base: unchanged, dates: unchanged.dates }), []);
});

test("status variant resolution shares concurrent lookups and refreshes after edits", async () => {
  const records: ProjectRecord[] = [{ $primaryKey: "a", pkLink: "v1", status: "Blocking point" }];
  const calls: QueryCall[] = [];
  const source = mockSource(records, calls);
  const filters = { ...EMPTY_FILTERS, statuses: ["Blocking Point"] };
  const [page, counts] = await Promise.all([
    loadPopulationPage(source, filters, undefined, signal()), loadPopulationCounts(source, filters, signal()),
  ]);
  assert.equal(page.rows.length, 1);
  assert.equal(counts.associations, 1);
  assert.equal(calls.filter(call => call.options.$groupBy && !call.condition).length, 1);
  assert.equal(calls.filter(call => call.options.$groupBy && call.condition).length, 0);
  records.push({ $primaryKey: "b", pkLink: "v2", status: "bLoCkInG pOiNt" });
  assert.equal((await loadPopulationCounts(source, filters, signal())).associations, 2);
  const controller = new AbortController();
  const cancelled = { aggregate: async () => {
    controller.abort(); return [{ $group: { status: "Blocking point" }, $count: 1 }];
  } } as unknown as PopulationSource;
  await assert.rejects(loadPopulationPage(cancelled, filters, undefined, controller.signal), { name: "AbortError" });
  let fail = true;
  const recovering = { aggregate: async () => {
    if (fail) throw new Error("Status lookup denied");
    return [];
  }, where: () => source } as unknown as PopulationSource;
  await assert.rejects(loadPopulationCounts(recovering, filters, signal()), /Status lookup denied/);
  fail = false;
  assert.equal((await loadPopulationCounts(recovering, filters, signal())).associations, 2);
});

test("comment loading reads only the exact linked vehicle and preserves full multiline content", async () => {
  let condition: unknown, options: unknown;
  const text = "First line\nSecond line " + "x".repeat(5000);
  const source = { where(value: unknown) {
    condition = value;
    return { async fetchPage(value: unknown) { options = value; return { data: [{ title: "v", historic: text }] }; } };
  } } as unknown as VehicleSource;
  assert.equal(await loadVehicleComment(source, "v", signal()), text);
  assert.deepEqual(condition, { title: { $eq: "v" } });
  assert.deepEqual(options, { $select: ["title", "historic"], $pageSize: 2 });
  const ambiguous = { where() { return { async fetchPage() { return { data: [{}, {}] }; } }; } } as unknown as VehicleSource;
  await assert.rejects(loadVehicleComment(ambiguous, "v", signal()), /exactly one/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(loadVehicleComment(source, "v", controller.signal), { name: "AbortError" });
});

test("pagination fetches one bounded server page per request", async () => {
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
  assert.ok(calls.every(call => call.kind === "page" && call.options.$pageSize === PAGE_SIZE));
  assert.deepEqual(calls.map(call => call.options.$nextPageToken), [undefined, "50", "100"]);
});

test("mixed statuses, variants and missing values preserve server order across pages", async () => {
  const variants = ["Customer Usage", "customer usage", "Functional Partial", "Blocking point", "BLOCKING POINT",
    "Workshop Activities", "Shipment", "In transit/Shipment", ...STATUS_ORDER.slice(5)];
  const records: ProjectRecord[] = Array.from({ length: 180 }, (_, index) => ({
    $primaryKey: `row-${index}`, pk: `row-${index}`, vin: String(index).padStart(4, "0"),
    status: variants[index % variants.length], projectConecned: index % 2 ? "A" : "B",
  }));
  records.push({ $primaryKey: "unknown", status: "Retired legacy" }, { $primaryKey: "null" }, { $primaryKey: "empty", status: "" });
  const calls: QueryCall[] = [];
  const source = mockSource(records, calls);
  const cursors: Array<string | undefined> = [undefined];
  const keys: string[] = [];
  do {
    const page = await loadPopulationPage(source, EMPTY_FILTERS, cursors.at(-1), signal());
    assert.equal(page.rows.length, Math.min(PAGE_SIZE, records.length - keys.length));
    keys.push(...page.rows.map(record => record.key));
    if (!page.nextPageToken) break;
    cursors.push(page.nextPageToken);
  } while (cursors.length < 10);
  assert.deepEqual(keys, records.map(record => record.$primaryKey));
  assert.equal(new Set(keys).size, records.length);
  assert.equal(calls.length, Math.ceil(records.length / PAGE_SIZE));
  assert.ok(calls.every(call => call.kind === "page"));
  const previous = await loadPopulationPage(source, EMPTY_FILTERS, cursors[1], signal());
  assert.deepEqual(previous.rows.map(record => record.key), keys.slice(50, 100));
  assert.equal(previous.nextPageToken, cursors[2]);
});

test("status changes leave a row in place unless the status filter excludes it", async () => {
  const records: ProjectRecord[] = Array.from({ length: 50 }, (_, index) => ({ $primaryKey: `usage-${index}`, status: "Customer Usage", projectConecned: "A" }));
  records.push({ $primaryKey: "blocked", status: "Blocking point", projectConecned: "A" }, { $primaryKey: "elsewhere", status: "Customer Usage", projectConecned: "B" });
  const calls: QueryCall[] = [];
  const source = mockSource(records, calls);
  const filters = { ...EMPTY_FILTERS, projects: ["A"] };
  const first = await loadPopulationPage(source, filters, undefined, signal());
  assert.equal(first.rows.length, 50);
  assert.equal(calls.filter(call => call.kind === "page").length, 1);
  const last = await loadPopulationPage(source, filters, first.nextPageToken, signal());
  assert.deepEqual(last.rows.map(record => record.key), ["blocked"]);
  assert.equal(last.nextPageToken, undefined);
  records[0].status = "Scrapped";
  const refreshed = await loadPopulationPage(source, filters, undefined, signal());
  assert.deepEqual(refreshed.rows.map(record => record.key), first.rows.map(record => record.key));
  assert.equal(refreshed.rows[0].status, "Scrapped");
  assert.deepEqual((await loadPopulationPage(source, { ...filters, statuses: ["Blocking Point"] }, undefined, signal())).rows.map(record => record.key), ["blocked"]);
  const emptyCalls: QueryCall[] = [];
  assert.deepEqual(await loadPopulationPage(mockSource([], emptyCalls), EMPTY_FILTERS, undefined, signal()), { rows: [], nextPageToken: undefined });
  assert.equal(emptyCalls.filter(call => call.kind === "page").length, 1);
});

test("a failed server page surfaces its error", async () => {
  const source = {
    async fetchPage() { throw new Error("Page access denied"); },
  } as unknown as PopulationSource;
  await assert.rejects(loadPopulationPage(source, EMPTY_FILTERS, undefined, signal()), /Page access denied/);
});

test("server filters find associations beyond the first unfiltered page", async () => {
  const calls: QueryCall[] = [];
  const result = await loadPopulationPage(mockSource(population(), calls), {
    search: " vin-05 ", projects: ["B"], statuses: ["Customer Usage"], unfinishedOnly: true,
  }, undefined, signal());
  assert.deepEqual(result.rows.map(item => item.key), ["project-53", "project-55", "project-59"]);
  assert.ok(calls.find(call => call.kind === "page")?.condition);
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

test("facet choices distinguish missing fields from an actual empty string", async () => {
  const source = mockSource([
    { $primaryKey: "missing" },
    { $primaryKey: "empty", projectConecned: "", status: "" },
    { $primaryKey: "named", projectConecned: "A", status: "Customer Usage" },
  ], []);
  const options = await loadPopulationOptions(source, signal());
  assert.deepEqual(options.projects, [{ value: "", count: 1 }, { value: EMPTY_STRING_CHOICE, count: 1 }, { value: "A", count: 1 }]);
  assert.deepEqual(options.statuses.find(option => option.value === ""), { value: "", count: 1 });
});

test("status choice counts use selected projects and association units while project choices remain global", async () => {
  const calls: QueryCall[] = [];
  const source = mockSource([
    { $primaryKey: "a1", pkLink: "shared", projectConecned: "A", status: "Ready" },
    { $primaryKey: "a2", pkLink: "shared", projectConecned: "A", status: "Ready" },
    { $primaryKey: "b1", pkLink: "shared", projectConecned: "B", status: "Ready" },
    { $primaryKey: "b2", projectConecned: "B", status: "Blocked" },
    { $primaryKey: "missing-project", status: "Unassigned" },
  ], calls);
  const selected = await loadPopulationOptions(source, signal(), ["A"]);
  assert.deepEqual(selected.statuses, [{ value: "Ready", count: 2 }]);
  assert.deepEqual(selected.projects, [{ value: "", count: 1 }, { value: "A", count: 2 }, { value: "B", count: 2 }]);
  const both = await loadPopulationOptions(source, signal(), ["A", "B"]);
  assert.deepEqual(both.statuses, [{ value: "Blocked", count: 1 }, { value: "Ready", count: 3 }]);
  const unspecified = await loadPopulationOptions(source, signal(), [""]);
  assert.deepEqual(unspecified.statuses, [{ value: "Unassigned", count: 1 }]);
  assert.ok(calls.every(call => call.kind === "aggregate"));
});

test("shared vehicle summary excludes unfinished-only while table totals retain it", async () => {
  const source = mockSource([
    { $primaryKey: "ongoing", pkLink: "v1", projectConecned: "A", status: "Ready", vin: "FIND-1" },
    { $primaryKey: "complete", pkLink: "v2", projectConecned: "A", status: "Ready", vin: "FIND-2", comOutReal: "2026-12-01" },
    { $primaryKey: "other-project", pkLink: "v3", projectConecned: "B", status: "Ready", vin: "FIND-3" },
    { $primaryKey: "other-status", pkLink: "v4", projectConecned: "A", status: "Blocked", vin: "FIND-4" },
    { $primaryKey: "other-search", pkLink: "v5", projectConecned: "A", status: "Ready", vin: "OTHER" },
  ], []);
  const filters = { ...EMPTY_FILTERS, projects: ["A"], statuses: ["Ready"], search: "FIND", unfinishedOnly: true };
  assert.deepEqual(await loadPopulationCounts(source, filters, signal()), { vehicles: 1, associations: 1 });
  assert.deepEqual(await loadPopulationCounts(source, { ...filters, unfinishedOnly: false }, signal()), { vehicles: 2, associations: 2 });
});

test("table pages load independently of a totals aggregation failure", async () => {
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
  const source = {
    async fetchPage() { return { data: [], nextPageToken: "continue" }; },
  } as unknown as PopulationSource;
  const page = await loadPopulationPage(source, EMPTY_FILTERS, undefined, signal());
  assert.equal(page.rows.length, 0);
  assert.equal(page.nextPageToken, "continue");
});

test("query properties match the supplied schema and its unstarted association remains eligible", async () => {
  const schema = JSON.parse(readFileSync(new URL("../../docs/vehicle-management-by-project/schema.json", import.meta.url), "utf8"));
  const available = new Set(schema.properties.map((property: { apiName: string }) => property.apiName));
  for (const field of [...PROJECT_FIELDS, "pk"]) assert.ok(available.has(field), `Unknown property ${field}`);
  const sample = JSON.parse(readFileSync(new URL("../../docs/vehicle-management-by-project/sample.json", import.meta.url), "utf8"));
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
  const repeating = { where() { return this; }, async fetchPage() { return { data: [], nextPageToken: "repeat" }; } } as unknown as PopulationSource;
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

function mockVehicles(pages: Array<{ data: VehicleRecord[]; nextPageToken?: string }>, conditions: unknown[], calls: MockOptions[]): VehicleSource {
  return {
    where(condition: unknown) {
      conditions.push(condition);
      return {
        async fetchPage(options: MockOptions) {
          calls.push(options);
          return pages[calls.length - 1];
        },
      };
    },
  } as unknown as VehicleSource;
}

test("vehicle join batches unique page references by title and follows vehicle pagination", async () => {
  const conditions: unknown[] = [];
  const calls: MockOptions[] = [];
  const vehicles = mockVehicles([
    { data: [{ title: "vehicle-a", title_: "Business title", vin: "MOTHER-VIN", vehicleId: "BUSINESS-ID", contremarque: "MARK" }], nextPageToken: "vehicle-next" },
    { data: [{ title: "vehicle-b", vin: "SECOND-VIN" }] },
  ], conditions, calls);
  const projectSource = {
    aggregate: async () => [{ $group: { status: null }, $count: 5 }],
    where() { return this; },
    async fetchPage() {
      return { data: [
        { $primaryKey: "first", pkLink: "vehicle-a", vin: "OWN-VIN" },
        { $primaryKey: "second", pkLink: "vehicle-a", vin: "  " },
        { $primaryKey: "third", pkLink: "vehicle-b" },
        { $primaryKey: "missing", pkLink: "unavailable-uuid" },
        { $primaryKey: "unlinked" },
      ], nextPageToken: "project-next" };
    },
  } as unknown as PopulationSource;
  const result = await loadPopulationPage(projectSource, EMPTY_FILTERS, undefined, signal(), vehicles);
  assert.deepEqual(conditions, [{ $or: [
    { title: { $eq: "vehicle-a" } }, { title: { $eq: "vehicle-b" } }, { title: { $eq: "unavailable-uuid" } },
  ] }]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].$select, VEHICLE_FIELDS);
  assert.equal(calls[0].$pageSize, PAGE_SIZE);
  assert.equal(calls[0].$snapshot, true);
  assert.equal(calls[1].$nextPageToken, "vehicle-next");
  assert.equal(result.nextPageToken, "project-next");
  assert.equal(result.rows.length, 5);
  assert.equal(result.rows[0].vin, "OWN-VIN");
  assert.equal(result.rows[1].vin, "MOTHER-VIN");
  assert.equal(result.rows[2].vin, "SECOND-VIN");
  for (const item of result.rows.slice(0, 2)) {
    assert.equal(item.vehicleId, "BUSINESS-ID");
    assert.equal(item.contremarque, "MARK");
    assert.equal(vehicleIdentifierText(item, "title_"), "Business title");
    assert.equal(item.vehicleKey, "vehicle-a");
    assert.equal(item.vehicleFound, true);
  }
  for (const item of result.rows.slice(3)) {
    assert.equal(item.vehicleFound, false);
    for (const identifier of Object.keys(IDENTIFIER_LABELS) as Array<keyof typeof IDENTIFIER_LABELS>) {
      assert.equal(vehicleIdentifierText(item, identifier), `${IDENTIFIER_LABELS[identifier]} not available`);
    }
  }
  assert.equal(vehicleIdentifierText(result.rows[2], "vehicleId"), "Vehicle ID not available");
});

test("empty and unlinked pages do not query vehicles", async () => {
  const conditions: unknown[] = [];
  const vehicles = mockVehicles([], conditions, []);
  assert.equal((await loadVehiclesForPage(vehicles, [], signal())).size, 0);
  assert.equal((await loadVehiclesForPage(vehicles, [{ $primaryKey: "unlinked", pkLink: "" }], signal())).size, 0);
  assert.deepEqual(conditions, []);
});

test("vehicle lookup rejects ambiguous titles and repeated cursors", async () => {
  const records = [{ $primaryKey: "project", pkLink: "vehicle" }];
  const duplicates = mockVehicles([{ data: [{ title: "vehicle" }, { title: "vehicle" }] }], [], []);
  await assert.rejects(loadVehiclesForPage(duplicates, records, signal()), /Multiple vehicles/);
  const repeating = mockVehicles([
    { data: [], nextPageToken: "repeat" }, { data: [], nextPageToken: "repeat" },
  ], [], []);
  await assert.rejects(loadVehiclesForPage(repeating, records, signal()), /repeated page token/);
});

test("vehicle lookup failures and obsolete responses do not produce a misleading joined page", async () => {
  const source = mockSource([{ $primaryKey: "project", pkLink: "vehicle" }], []);
  const denied = { where() { return { async fetchPage() { throw new Error("Vehicle access denied"); } }; } } as unknown as VehicleSource;
  await assert.rejects(loadPopulationPage(source, EMPTY_FILTERS, undefined, signal(), denied), /Vehicle access denied/);
  const controller = new AbortController();
  const obsolete = { where() { return { async fetchPage() {
    controller.abort();
    return { data: [{ title: "vehicle", vehicleId: "obsolete" }] };
  } }; } } as unknown as VehicleSource;
  await assert.rejects(loadPopulationPage(source, EMPTY_FILTERS, undefined, controller.signal, obsolete), { name: "AbortError" });
});

test("vehicle lookup properties match the documented mother entity", () => {
  const schema = JSON.parse(readFileSync(new URL("../../docs/vehicle-management-main/schema.json", import.meta.url), "utf8"));
  const available = new Set(schema.properties.map((property: { apiName: string }) => property.apiName));
  for (const field of VEHICLE_FIELDS) assert.ok(available.has(field), `Unknown vehicle property ${field}`);
});

function searchableVehicles(records: VehicleRecord[], calls: QueryCall[]): VehicleSource {
  return {
    where(condition: PopulationCondition) {
      return {
        async fetchPage(options: MockOptions) {
          calls.push({ kind: "page", options, condition });
          const matching = records.filter(record => matches({ $primaryKey: "vehicle", ...record }, condition));
          const offset = Number(options.$nextPageToken ?? 0);
          const end = offset + options.$pageSize!;
          return { data: matching.slice(offset, end), nextPageToken: end < matching.length ? String(end) : undefined };
        },
      };
    },
  } as unknown as VehicleSource;
}

test("business search covers all four mother fields, every vehicle page, and excludes the internal title", async () => {
  const calls: QueryCall[] = [];
  const records = Array.from({ length: 55 }, (_, index) => ({ title: `uuid-${index}`, title_: `TOKEN title ${index}` }));
  const source = searchableVehicles([
    ...records,
    { title: "id-match", vehicleId: "TOKEN-ID" },
    { title: "mark-match", contremarque: "TOKEN-MARK" },
    { title: "vin-match", vin: "TOKEN-VIN" },
    { title: "TOKEN-INTERNAL-UUID", title_: "Other business title" },
  ], calls);
  const keys = await searchVehicleKeys(source, " TOKEN ", signal());
  assert.equal(keys.length, 58);
  assert.ok(keys.includes("uuid-54"));
  for (const key of ["id-match", "mark-match", "vin-match"]) assert.ok(keys.includes(key));
  assert.ok(!keys.includes("TOKEN-INTERNAL-UUID"));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].options.$select, ["title"]);
  assert.equal(calls[1].options.$nextPageToken, "50");
});

test("business search filters the full bound association population and counts with project, status and unfinished filters", async () => {
  const records = population();
  const projects = mockSource(records, []);
  const vehicles = searchableVehicles([
    { title: records[53].pkLink, title_: "FIND title", vin: "OTHER-VIN" },
    { title: records[59].pkLink, vehicleId: "FIND-ID" },
    { title: records[4].pkLink, contremarque: "FIND-MARK" },
  ], []);
  const filters = { search: "FIND", projects: ["B"], statuses: ["Customer Usage"], unfinishedOnly: true };
  const page = await loadPopulationPage(projects, filters, undefined, signal(), vehicles);
  assert.deepEqual(page.rows.map(item => item.key), ["project-53", "project-59"]);
  assert.equal(page.rows[0].title_, "FIND title");
  assert.equal(page.rows[1].vehicleId, "FIND-ID");
  assert.deepEqual(await loadPopulationCounts(projects, filters, signal(), vehicles), { associations: 2, vehicles: 2 });
});

test("association VIN search remains available without a mother match and internal UUID search is removed", async () => {
  const projects = mockSource([
    { $primaryKey: "vin", vin: "FIND-VIN", pkLink: "unavailable" },
    { $primaryKey: "internal", vin: "OTHER", pkLink: "FIND-UUID" },
  ], []);
  const vehicles = searchableVehicles([], []);
  const filters = { ...EMPTY_FILTERS, search: "FIND" };
  const page = await loadPopulationPage(projects, filters, undefined, signal(), vehicles);
  assert.deepEqual(page.rows.map(item => item.key), ["vin"]);
  assert.deepEqual(await loadPopulationCounts(projects, filters, signal(), vehicles), { associations: 1, vehicles: 1 });
  assert.equal(page.rows[0].vehicleFound, false);
  assert.equal(vehicleIdentifierText(page.rows[0], "title_"), "Title not available");
});

test("business search handles whitespace, repeated cursors, cancellation and failed queries", async () => {
  const calls: unknown[] = [];
  assert.deepEqual(await searchVehicleKeys(mockVehicles([], calls, []), "  ", signal()), []);
  assert.deepEqual(calls, []);
  const repeated = mockVehicles([{ data: [], nextPageToken: "again" }, { data: [], nextPageToken: "again" }], [], []);
  await assert.rejects(searchVehicleKeys(repeated, "term", signal()), /repeated page token/);
  const controller = new AbortController();
  const obsolete = { where() { return { async fetchPage() {
    controller.abort(); return { data: [{ title: "stale" }] };
  } }; } } as unknown as VehicleSource;
  await assert.rejects(searchVehicleKeys(obsolete, "term", controller.signal), { name: "AbortError" });
  const denied = { where() { return { async fetchPage() { throw new Error("Search denied"); } }; } } as unknown as VehicleSource;
  const source = mockSource(population(), []);
  const filters = { ...EMPTY_FILTERS, search: "term" };
  await assert.rejects(loadPopulationPage(source, filters, undefined, signal(), denied), /Search denied/);
  await assert.rejects(loadPopulationCounts(source, filters, signal(), denied), /Search denied/);
});

test("all identity, usage and characteristic filter properties exist as strings in the vehicle schema", () => {
  const schema = JSON.parse(readFileSync(new URL("../../docs/vehicle-management-main/schema.json", import.meta.url), "utf8"));
  assert.equal(CHARACTERISTIC_FIELDS.length, 13);
  for (const field of CHARACTERISTIC_FIELDS) assert.ok(schema.properties.some((property: { apiName: string; type: string }) => property.apiName === field && property.type === "String"));
});

test("characteristic selections combine values with OR, fields with AND, and null with empty", () => {
  const condition = buildCharacteristicFilter({ energy: ["BEV", "MHEV"], aee: [""] }) as PopulationCondition;
  assert.equal(matches({ $primaryKey: "a", ...{ energy: "BEV", aee: null } }, condition), true);
  assert.equal(matches({ $primaryKey: "b", ...{ energy: "MHEV", aee: "" } }, condition), true);
  assert.equal(matches({ $primaryKey: "c", ...{ energy: "ICE", aee: "" } }, condition), false);
  assert.equal(matches({ $primaryKey: "d", ...{ energy: "BEV", aee: "Other" } }, condition), false);
  assert.equal(buildCharacteristicFilter({ energy: [] }), undefined);
  assert.equal(populationFilterKey({ ...EMPTY_FILTERS, characteristics: { energy: ["MHEV", "BEV"], aee: ["A"] } }),
    populationFilterKey({ ...EMPTY_FILTERS, characteristics: { aee: ["A"], energy: ["BEV", "MHEV"] } }));
  assert.notEqual(populationFilterKey(EMPTY_FILTERS), populationFilterKey({ ...EMPTY_FILTERS, characteristics: { energy: ["BEV"] } }));
  assert.equal(populationFilterKey(EMPTY_FILTERS), populationFilterKey({ ...EMPTY_FILTERS, characteristics: { energy: [] } }));
});

test("characteristics intersect business search and association VIN search, existing filters, and totals", async () => {
  const projects = mockSource([
    { $primaryKey: "own-vin", pkLink: "v1", vin: "FIND-OWN", projectConecned: "A", status: "Ready" },
    { $primaryKey: "mother-title", pkLink: "v2", projectConecned: "A", status: "Ready" },
    { $primaryKey: "wrong-energy", pkLink: "v3", vin: "FIND-OWN", projectConecned: "A", status: "Ready" },
    { $primaryKey: "wrong-program", pkLink: "v4", vin: "FIND-OWN", projectConecned: "A", status: "Ready" },
    { $primaryKey: "wrong-project", pkLink: "v1", vin: "FIND-OWN", projectConecned: "B", status: "Ready" },
    { $primaryKey: "completed", pkLink: "v1", vin: "FIND-OWN", projectConecned: "A", status: "Ready", comOutReal: "2026-12-01" },
    { $primaryKey: "wrong-status", pkLink: "v1", vin: "FIND-OWN", projectConecned: "A", status: "Other" },
    { $primaryKey: "unlinked", vin: "FIND-OWN", projectConecned: "A", status: "Ready" },
  ], []);
  const vehicles = searchableVehicles([
    { title: "v1", energy: "BEV", program: "P1", vin: "OTHER" },
    { title: "v2", energy: "MHEV", program: "P1", title_: "FIND-TITLE" },
    { title: "v3", energy: "ICE", program: "P1" },
    { title: "v4", energy: "BEV", program: "P2" },
  ], []);
  const filters = { search: "FIND", projects: ["A"], statuses: ["Ready"], unfinishedOnly: true, characteristics: { energy: ["BEV", "MHEV"], program: ["P1"] } };
  const page = await loadPopulationPage(projects, filters, undefined, signal(), vehicles);
  assert.deepEqual(page.rows.map(item => item.key), ["own-vin", "mother-title"]);
  assert.deepEqual(await loadPopulationCounts(projects, filters, signal(), vehicles), { associations: 2, vehicles: 2 });
  const drafts = editDateDraft(new Map(), page.rows[0], "comInReal", today);
  const narrower = await loadPopulationPage(projects, { ...filters, characteristics: { energy: ["MHEV"] } }, undefined, signal(), vehicles);
  assert.deepEqual(narrower.rows.map(item => item.key), ["mother-title"]);
  assert.equal(drafts.get("own-vin")?.dates.comInReal, today);
});

test("shared Vehicle ID, Contremarque, VIN and Usage Type match exact vehicle values with association status", async () => {
  const projects = mockSource([
    { $primaryKey: "matching", pkLink: "v1", projectConecned: "A", status: "Ready" },
    { $primaryKey: "other-project", pkLink: "v1", projectConecned: "B", status: "Ready" },
    { $primaryKey: "other-status", pkLink: "v1", projectConecned: "A", status: "Other" },
    { $primaryKey: "prefix-only", pkLink: "v2", projectConecned: "A", status: "Ready" },
    { $primaryKey: "other-usage", pkLink: "v3", projectConecned: "A", status: "Ready" },
  ], []);
  const vehicles = searchableVehicles([
    { title: "v1", vehicleId: "ID1", contremarque: "CM1", vin: "VIN1", usageType: "Development" },
    { title: "v2", vehicleId: "ID12", contremarque: "CM1", vin: "VIN1", usageType: "Development" },
    { title: "v3", vehicleId: "ID1", contremarque: "CM1", vin: "VIN1", usageType: "Fleet" },
  ], []);
  const incoming = { projects: ["A"], statuses: ["Ready"], vehicleId: ["ID1"], contremarque: ["CM1"], vin: ["VIN1"], usageType: ["Development"] };
  const filters = syncSharedFilters(EMPTY_FILTERS, {}, incoming);
  assert.deepEqual((await loadPopulationPage(projects, filters, undefined, signal(), vehicles)).rows.map(item => item.key), ["matching"]);
  assert.deepEqual(await loadPopulationCounts(projects, filters, signal(), vehicles), { associations: 1, vehicles: 1 });
  const broadened = syncSharedFilters(filters, incoming, { ...incoming, vehicleId: [], usageType: [] });
  assert.equal((await loadPopulationCounts(projects, broadened, signal(), vehicles)).associations, 3);
});

test("characteristic matching spans every vehicle page and excludes all rows when no vehicles match", async () => {
  const records = population();
  const projects = mockSource(records, []);
  const vehicles = searchableVehicles(Array.from({ length: 60 }, (_, index) => ({ title: `vehicle-${index}`, energy: "BEV" })), []);
  const filters = { ...EMPTY_FILTERS, characteristics: { energy: ["BEV"] } };
  const first = await loadPopulationPage(projects, filters, undefined, signal(), vehicles);
  const second = await loadPopulationPage(projects, filters, first.nextPageToken, signal(), vehicles);
  assert.equal(first.rows.length, 50);
  assert.equal(second.rows[0].key, "project-50");
  assert.deepEqual(await loadPopulationCounts(projects, filters, signal(), vehicles), { associations: 120, vehicles: 60 });
  const emptyFilters = { ...filters, characteristics: { energy: ["ICE"] } };
  const missingAndEmpty = mockSource([{ $primaryKey: "null" }, { $primaryKey: "empty", pkLink: "" }], []);
  assert.equal((await loadPopulationPage(missingAndEmpty, emptyFilters, undefined, signal(), vehicles)).rows.length, 0);
  assert.deepEqual(await loadPopulationCounts(projects, emptyFilters, signal(), vehicles), { associations: 0, vehicles: 0 });
  await assert.rejects(loadPopulationPage(projects, filters, undefined, signal()), /connected vehicle source/);
});

test("characteristic choices cover all selected-project pages, count distinct vehicles, and distinguish missing and empty values", async () => {
  const projects = mockSource([
    ...Array.from({ length: 61 }, (_, index) => ({ $primaryKey: `p-${index}`, pkLink: `v-${index}`, projectConecned: "A" })),
    { $primaryKey: "duplicate", pkLink: "v-0", projectConecned: "A" },
    { $primaryKey: "outside", pkLink: "outside", projectConecned: "B" },
    { $primaryKey: "unavailable", pkLink: "unavailable", projectConecned: "A" },
  ], []);
  const calls: QueryCall[] = [];
  const vehicles = searchableVehicles([
    ...Array.from({ length: 61 }, (_, index) => ({ title: `v-${index}`, energy: index % 2 ? "MHEV" : "BEV", aee: index % 2 ? "" : null })),
    { title: "outside", energy: "ICE" },
  ], calls);
  const options = await loadCharacteristicOptions(projects, vehicles, ["A"], signal());
  assert.deepEqual(options.energy, [{ value: "BEV", count: 31 }, { value: "MHEV", count: 30 }]);
  assert.deepEqual(options.aee, [{ value: "", count: 31 }, { value: EMPTY_STRING_CHOICE, count: 30 }]);
  assert.equal(Object.keys(options).length, CHARACTERISTIC_FIELDS.length);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.$pageSize, CHOICE_PAGE_SIZE);
  assert.deepEqual(calls[0].options.$select, ["title", ...CHARACTERISTIC_FIELDS]);
  const otherProject = await loadCharacteristicOptions(projects, vehicles, ["B"], signal());
  assert.deepEqual(otherProject.energy, [{ value: "ICE", count: 1 }]);
});

test("characteristic option loads surface failures, reject repeated cursors and discard obsolete responses", async () => {
  const source = mockSource([{ $primaryKey: "p", pkLink: "v" }], []);
  const denied = { where() { return { async fetchPage() { throw new Error("Choices denied"); } }; } } as unknown as VehicleSource;
  await assert.rejects(loadCharacteristicOptions(source, denied, [], signal()), /Choices denied/);
  const repeated = { async fetchPage() { return { data: [], nextPageToken: "repeat" }; } } as unknown as PopulationSource;
  await assert.rejects(loadCharacteristicOptions(repeated, searchableVehicles([], []), [], signal()), /repeated page token/);
  const controller = new AbortController();
  const obsolete = { async fetchPage() { controller.abort(); return { data: [] }; } } as unknown as PopulationSource;
  await assert.rejects(loadCharacteristicOptions(obsolete, searchableVehicles([], []), [], controller.signal), { name: "AbortError" });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test("choice lookups overlap within the concurrency bound, publish progress and reduce 1000-row request count", async () => {
  const associationCalls: QueryCall[] = [];
  const vehicleCalls: QueryCall[] = [];
  const count = 1000;
  const projects = mockSource(Array.from({ length: count }, (_, index) => ({ $primaryKey: `p-${index}`, pkLink: `v-${index}` })), associationCalls);
  const baseVehicles = searchableVehicles(Array.from({ length: count }, (_, index) => ({ title: `v-${index}`, energy: "BEV" })), vehicleCalls);
  const gates: ReturnType<typeof deferred<void>>[] = [];
  const started = deferred<void>();
  const progressed = deferred<void>();
  const snapshots: number[] = [];
  let active = 0;
  let peak = 0;
  let releaseAll = false;
  const vehicles = { where(condition: PopulationCondition) {
    const matching = baseVehicles.where(condition);
    return { async fetchPage(options: MockOptions) {
      const gate = deferred<void>();
      gates.push(gate);
      active++;
      peak = Math.max(peak, active);
      if (active === CHOICE_CONCURRENCY) started.resolve();
      try {
        if (!releaseAll) await gate.promise;
        return await matching.fetchPage(options);
      } finally { active--; }
    } };
  } } as unknown as VehicleSource;
  const loading = loadCharacteristicOptions(projects, vehicles, [], signal(), value => {
    snapshots.push(value.energy[0].count);
    progressed.resolve();
  });
  await started.promise;
  assert.equal(associationCalls.length, CHOICE_CONCURRENCY);
  gates[1].resolve(); // Complete out of order while other batches are still pending.
  await progressed.promise;
  assert.equal(snapshots[0], CHOICE_PAGE_SIZE);
  releaseAll = true;
  for (const gate of gates) gate.resolve();
  const result = await loading;
  assert.equal(peak, CHOICE_CONCURRENCY);
  assert.equal(active, 0);
  assert.deepEqual(result.energy, [{ value: "BEV", count }]);
  assert.equal(snapshots.at(-1), count);
  assert.equal(associationCalls.length, Math.ceil(count / CHOICE_PAGE_SIZE));
  assert.equal(vehicleCalls.length, Math.ceil(count / CHOICE_PAGE_SIZE));
  assert.ok(associationCalls.length + vehicleCalls.length < 2 * Math.ceil(count / PAGE_SIZE));
});

test("completed choice cache reuses reordered projects and isolates scopes, expires, and refreshes", async () => {
  let now = 0;
  const loader = createCharacteristicOptionsLoader(() => now);
  const calls: QueryCall[] = [];
  const records = [{ $primaryKey: "p", pkLink: "v", projectConecned: "A" }];
  const vehicleRecords = [{ title: "v", energy: "BEV" }];
  const projects = mockSource(records, calls);
  const vehicles = searchableVehicles(vehicleRecords, []);
  const first = await loader.load(projects, vehicles, ["A", "B"], signal());
  const requestCount = calls.length;
  assert.equal(await loader.load(projects, vehicles, ["B", "A"], signal()), first);
  assert.equal(calls.length, requestCount);
  await loader.load(projects, vehicles, ["A"], signal());
  assert.equal(calls.length, requestCount + 1);
  await loader.load(mockSource(records, calls), vehicles, ["A", "B"], signal());
  assert.equal(calls.length, requestCount + 2);
  await loader.load(projects, searchableVehicles(vehicleRecords, []), ["A", "B"], signal());
  assert.equal(calls.length, requestCount + 3);
  loader.invalidate(projects, vehicles, ["B", "A"]);
  await loader.load(projects, vehicles, ["A", "B"], signal());
  assert.equal(calls.length, requestCount + 4);
  now += CHOICE_CACHE_TTL_MS;
  await loader.load(projects, vehicles, ["A", "B"], signal());
  assert.equal(calls.length, requestCount + 5);
});

test("partial, failed and cancelled choice loads are never cached or published after cancellation", async () => {
  const loader = createCharacteristicOptionsLoader();
  const calls: QueryCall[] = [];
  const projects = mockSource([{ $primaryKey: "p", pkLink: "v" }], calls);
  const vehicles = searchableVehicles([{ title: "v", energy: "BEV" }], []);
  const controller = new AbortController();
  let progressCount = 0;
  await assert.rejects(loader.load(projects, vehicles, [], controller.signal, () => {
    progressCount++; controller.abort();
  }), { name: "AbortError" });
  assert.equal(progressCount, 1);
  const complete = await loader.load(projects, vehicles, [], signal());
  assert.deepEqual(complete.energy, [{ value: "BEV", count: 1 }]);
  assert.equal(calls.length, 2);
  const denied = { where() { return { async fetchPage() { throw new Error("Failed lookup"); } }; } } as unknown as VehicleSource;
  await assert.rejects(loader.load(projects, denied, [], signal()), /Failed lookup/);
  await assert.rejects(loader.load(projects, denied, [], signal()), /Failed lookup/);
  assert.equal(calls.length, 4);
  const gate = deferred<void>();
  const started = deferred<void>();
  const lateVehicles = { where() { return { async fetchPage() {
    started.resolve(); await gate.promise; return { data: [{ title: "v", energy: "late" }] };
  } }; } } as unknown as VehicleSource;
  const lateController = new AbortController();
  const lateLoad = loader.load(projects, lateVehicles, [], lateController.signal, () => { progressCount++; });
  await started.promise;
  lateController.abort(); gate.resolve();
  await assert.rejects(lateLoad, { name: "AbortError" });
  assert.equal(progressCount, 1);
});


test("shared JSON hydrates missing/empty values and changes preserve other rules and independent dates", () => {
  const state = readSharedFilterState(JSON.stringify({ version: 1, query: "ABC", rules: {
    project: { values: ["A"] }, status: { values: ["Blocking point"] },
    drivetrain: { values: ["__missing__", "", "Automatic"] },
    configuration: { values: ["22.25"] }, usageDetail: { values: ["Fleet"] },
    contremarque: { values: [], prefix: "02Q" }, adasWave: { values: ["Wave 3"] },
  }, usage: { mode: "date", date: "2026-12-01" }, configuration: { mode: "date", date: "2026-12-15" } }));
  const controls = filtersFromSharedState(state, true);
  assert.deepEqual(controls.statuses, ["Blocking Point"]);
  assert.deepEqual(controls.characteristics?.drivetrain, ["", EMPTY_STRING_CHOICE, "Automatic"]);
  const next = patchSharedFilterState(state, controls, { ...controls, projects: ["B"], characteristics: { ...controls.characteristics, drivetrain: ["", "Manual"] } });
  assert.deepEqual(next.rules.drivetrain.values, ["__missing__", "Manual"]);
  assert.deepEqual(next.rules.project.values, ["B"]);
  for (const field of ["configuration", "usageDetail", "contremarque", "adasWave"]) assert.deepEqual(next.rules[field], state.rules[field]);
  assert.deepEqual(next.usage, state.usage); assert.deepEqual(next.configuration, state.configuration);
  assert.equal(next.query, "ABC");
  assert.equal(filtersFromSharedState(next).unfinishedOnly, false);
});

test("clearing Commissioning controls broadens shared rules without erasing unsupported criteria", () => {
  const state = readSharedFilterState('{"version":1,"query":"VIN","rules":{"project":{"values":["A"]},"energy":{"values":["__missing__"]},"configuration":{"values":["22.25"]}}}');
  const next = patchSharedFilterState(state, filtersFromSharedState(state), EMPTY_FILTERS);
  assert.equal(next.query, ""); assert.deepEqual(next.rules, { configuration: { values: ["22.25"] } });
  const empty = { ...EMPTY_FILTERS, characteristics: { energy: [EMPTY_STRING_CHOICE] } };
  assert.deepEqual(patchSharedFilterState(next, EMPTY_FILTERS, empty).rules.energy.values, [""]);
  assert.throws(() => readSharedFilterState('{"version":2}'));
  assert.throws(() => readSharedFilterState('{"version":1,"query":"","rules":{"energy":{"values":[null]}}}'));
});

test("rapid edits patch the newest JSON rather than dropping preceding control changes", () => {
  const state = readSharedFilterState();
  const initial = filtersFromSharedState(state);
  const project = { ...initial, projects: ["A"] };
  const first = patchSharedFilterState(state, initial, project);
  const second = patchSharedFilterState(first, project, { ...project, statuses: ["Blocking Point"] });
  assert.deepEqual(second.rules, { project: { values: ["A"] }, status: { values: ["Blocking Point"] } });
  const hydrated = filtersFromSharedState(second, true);
  assert.deepEqual(patchSharedFilterState(second, hydrated, hydrated), second);
});


test("shared usage choices scope effective history to every base-vehicle page and distinguish null from empty", async () => {
  const clauses: unknown[] = [];
  const usage = { where(condition: unknown) { clauses.push(condition); return this; }, async aggregate() { return [
    { $group: { usageType: null }, $count: 1 }, { $group: { usageType: "" }, $count: 1 }, { $group: { usageType: "PSCV" }, $count: 1 },
  ]; } } as unknown as UsageSource;
  const vehicles = { async fetchPage(options: { $nextPageToken?: string }) { return options.$nextPageToken
    ? { data: [{ $primaryKey: "second" }] } : { data: [{ $primaryKey: "first" }], nextPageToken: "next" }; } } as unknown as VehicleSource;
  const raw = JSON.stringify({ version: 1, query: "", rules: { usageDetail: { values: ["__missing__", "Fleet A"] } }, usage: { mode: "date", date: "2026-12-01" } });
  assert.deepEqual(await loadSharedUsageOptions(usage, vehicles, raw, signal()), [
    { value: "", count: 1 }, { value: EMPTY_STRING_CHOICE, count: 1 }, { value: "PSCV", count: 1 },
  ]);
  assert.deepEqual(clauses[0], { $or: [{ vehicleTitle: { $in: ["first", "second"] } }] });
  assert.deepEqual(clauses[1], { usageFrom: { $lte: "2026-12-01T00:00:00.000Z" }, $or: [{ usageTo: { $gt: "2026-12-01T00:00:00.000Z" } }, { usageTo: { $isNull: true } }] });
  assert.deepEqual(clauses[2], { $or: [{ fleetName: { $isNull: true }, customer: { $isNull: true } }, { $or: [{ fleetName: { $eq: "Fleet A" } }, { customer: { $eq: "Fleet A" } }] }] });
});


test("additional choice scope leaves covered filters unchanged and includes only unexposed rules", () => {
  const state = { version: 1, query: "VIN", rules: { project: { values: ["A"] }, status: { values: ["Blocking Point"] }, energy: { values: ["BEV"] }, usageType: { values: ["PSCV"] } } };
  assert.equal(additionalSharedChoiceState(JSON.stringify(state)), undefined);
  const extra = { ...state, rules: { ...state.rules, configuration: { values: ["22.25"] }, usageDetail: { values: ["Fleet A", "__missing__"] }, adasWave: { values: ["Wave 3"] } }, usage: { mode: "date", date: "2026-12-01" }, configuration: { mode: "date", date: "2026-12-15" } };
  const scope = JSON.parse(additionalSharedChoiceState(JSON.stringify(extra))!);
  assert.equal(scope.query, "");
  assert.deepEqual(scope.rules, { configuration: extra.rules.configuration, usageDetail: extra.rules.usageDetail, adasWave: extra.rules.adasWave, usageType: state.rules.usageType });
  assert.deepEqual(scope.usage, extra.usage); assert.deepEqual(scope.configuration, extra.configuration);
  // Changing covered selections must not recompute or narrow the extra scope.
  assert.equal(additionalSharedChoiceState(JSON.stringify(extra)), additionalSharedChoiceState(JSON.stringify({ ...extra, query: "another VIN", rules: { ...extra.rules, project: { values: ["B"] }, energy: { values: ["ICE"] } } })));
});

test("inherited prefixes and dated usage remain extra constraints without freezing other controls", () => {
  const state = { version: 1, query: "", rules: { contremarque: { values: ["other"], prefix: "02Q" }, step: { values: ["BM"] } } };
  const scoped = JSON.parse(additionalSharedChoiceState(JSON.stringify(state))!);
  assert.deepEqual(scoped.rules, { contremarque: state.rules.contremarque });
  const dated = { version: 1, query: "", rules: { usageType: { values: ["PSCV"] } }, usage: { mode: "date", date: "2026-12-01" } };
  assert.deepEqual(JSON.parse(additionalSharedChoiceState(JSON.stringify(dated))!).rules, dated.rules);
  assert.equal(additionalSharedChoiceState(JSON.stringify({ ...dated, rules: {} })), undefined, "date without a criterion never restricts choices");
});
